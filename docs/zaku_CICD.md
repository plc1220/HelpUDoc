# Zaku CI/CD with Harbor, Jenkins and Argo CD

Working plan for automatic builds and deploys on zaku. Branch `chore/zaku-cicd`, created from `chore/adapt-zaku` on 2026-12-01. The deploy itself is in [zaku_steps.md](zaku_steps.md).

## Context

Zaku has no CI. The app images are pinned to `gcr.io/my-rd-coe-demo-gen-ai/helpudoc-*:c5108e6f…`. They change only when someone edits `infra/zaku/k8s` and runs `kubectl apply`.

The goal is a pipeline that runs entirely inside zaku. Jenkins builds the images from git, pushes them to Harbor, and writes the new tag into the manifests. Argo CD applies the manifests to the cluster.

## Decisions

| Topic | Decision | Date |
|---|---|---|
| Where Jenkins and Argo CD run | On zaku, in new namespaces `jenkins` and `argocd` | 2026-12-01 |
| Who builds images | Jenkins builds all four images from source and pushes them to Harbor. Zaku stops pulling app images from GCR. This replaces the "keep GCR" decision in [zaku_steps.md](zaku_steps.md) and needs the senior's approval | 2026-12-01 |
| Config repo | No separate repo. Argo CD watches `infra/zaku/k8s` in `plc1220/HelpUDoc`, and Jenkins writes tags into the same folder | 2026-12-01 |
| Branch | All CI/CD work happens on `chore/zaku-cicd`, a branch from `chore/adapt-zaku`. Argo CD and Jenkins track it until it merges, then `master`. `master` has no branch protection, so Jenkins can push there. Push the branch to GitHub before step 2, because Argo CD and Jenkins read from GitHub, not from the laptop | 2026-12-01 |
| Order | Harbor, then Argo CD, then the switch to Harbor, then Jenkins | 2026-12-01 |

## What exists today

Checked on 2026-12-01.

| Piece | State |
|---|---|
| Harbor | Runs in namespace `harbor`. ZStack installed it with Helm. Version v2.6.0, logins stored in Harbor's own database. Address `https://10.3.100.105:10043`, served through port 10043 of the nginx controller's LoadBalancer Service in `zstack-middleware`. The laptop reaches it. ZStack's own CA (issuer "Untrusted CA") signed the certificate, which has CN `*.myharbor.com` and covers IP 10.3.100.105. ZStack set containerd to trust that CA: `/etc/containerd/certs.d/10.3.100.105:10043/` holds `hosts.toml` and `ca.crt`, and the node pulls from Harbor (step 1a). ZStack's auto-injected Secret `secret-edge` holds a login for this host. No HelpUDoc pod pulls from Harbor yet |
| Jenkins | Not on zaku and not in the repo |
| Argo CD | Not on zaku (no `argoproj` CRDs) and not in the repo |
| Current CI | GitHub Actions `.github/workflows/deploy-gke.yml` builds into GCR with buildx and deploys to GKE only |
| Zaku manifests | `infra/zaku/k8s`, on `chore/adapt-zaku` and `chore/zaku-cicd`, not on `master` |
| Other registry | `10.3.100.104:7701` is ZStack's own mirror for system images. We don't use it |

## Target pipeline

```
push to chore/zaku-cicd
  -> Jenkins polls git every 5 min (skips commits that only touch infra/zaku/k8s)
  -> BuildKit builds backend, frontend, agent, inline-sandbox in parallel
  -> push to 10.3.100.105:10043/helpudoc/helpudoc-<name>:<git sha>
  -> smoke tests run in pods started from the new agent and sandbox images
  -> Jenkins rewrites the tag in infra/zaku/k8s, commits, pushes
  -> Argo CD sees the commit (polls every 3 min) and syncs infra/zaku/k8s to the cluster
```

Jenkins polls because GitHub can't send webhooks into zaku's private network.

The build uses BuildKit because three Dockerfiles use `RUN --mount=type=cache` (`backend/Dockerfile.gke:13`, `frontend/Dockerfile.gke:7`, `agent/Dockerfile.gke:50`). Kaniko doesn't support that flag, and the Kaniko project was archived in 2025.

## Why Jenkins commits to git

Argo CD only reads git. It makes the cluster match the YAML in `infra/zaku/k8s` and takes no orders from Jenkins. So the only way for Jenkins to deploy a new tag is to edit the tag in the YAML, commit, and push. That commit is the tag-bump commit.

Reading the repo works without a login if the repo is public, but GitHub always requires one for a push. Jenkins needs a GitHub token with write access to `plc1220/HelpUDoc`. Without it, Jenkins still builds and pushes images, but nothing gets deployed.

A tag-bump commit is itself a new commit on the branch. Without a rule, Jenkins would build it, push another bump commit, build that, and repeat forever. The Jenkins Git setting "excluded regions" stops this: when a new commit only changes files under `infra/zaku/k8s/`, Jenkins doesn't start a build. A hand edit that only touches the zaku YAML, such as a memory limit, also skips the build. That's correct, since no code changed, and Argo CD still applies the edit.

## Who does what

You run every command that changes the cluster. Claude writes the files, gives one command group per step with the expected output, and checks the pasted output.

## Sequence

Each step works without the next one and has its own rollback.

| # | Step | Changes the running app? | Rollback |
|---|---|---|---|
| 1 | Harbor gate | No | Delete the test pod and image |
| 2 | Argo CD, adopting the current GCR state | No, the sync shows no diff | `helm uninstall`, with the Application's cascade delete off |
| 3 | Switch the app to Harbor through Argo CD | Yes, same image tag from a new registry | `git revert` the switch commit |
| 4 | Jenkins | Yes, new builds | `git revert` a bump commit |
| 5 | Clean up the GCR pull secret, move to `master` | No | Re-add the secret name |

Each step ends with one test. Run it before the step and see it fail (red), then run it after the step and see it pass (green). Progress and test results go in the [BACKLOG](#backlog).

### 1. Harbor gate

This is the biggest unknown. Everything after it depends on the answer.

#### 1a. Node check, before creating anything

Run these on the zaku node as root, in the same shell used for the gVisor install. `crictl pull` goes through containerd's CRI, the same path the kubelet uses for pods, so a pull that works here also works for pods. The test image is `zstackio-market/inspection-scratch:latest`, 626 KB, in ZStack's public Harbor project, so the pull needs no login.

```bash
# 1. Harbor answers from the node
curl -sk https://10.3.100.105:10043/api/v2.0/ping; echo
# expect: Pong

# 2. Does containerd have registry settings for Harbor?
grep -n 'config_path' /etc/containerd/config.toml
ls -R /etc/containerd/certs.d/ 2>/dev/null
cat /etc/containerd/certs.d/10.3.100.105:10043/hosts.toml 2>/dev/null

# 3. Pull through containerd's CRI, like a pod would
crictl pull 10.3.100.105:10043/zstackio-market/inspection-scratch:latest

# 4. Remove only the name the test added
ctr -n k8s.io images rm 10.3.100.105:10043/zstackio-market/inspection-scratch:latest
```

Use `ctr images rm`, not `crictl rmi`. `crictl rmi` deletes the whole image with every name that points at it, including names ZStack's components use. `ctr images rm` removes one name only.

How to read the result of command 3:

| Output | Meaning | Next |
|---|---|---|
| `Image is up to date for sha256:…` | Containerd trusts Harbor | Continue to 1b |
| `x509: certificate signed by unknown authority` or `x509: certificate is valid for *.myharbor.com, not 10.3.100.105` | Containerd doesn't trust Harbor's certificate | Ask ZStack for a `hosts.toml` and CA for `10.3.100.105:10043` |
| `connection refused` or a timeout | The node can't reach port 10043 | Check command 1, ask ZStack |

Command 2 shows whether ZStack already set this up. `config_path` should point at `/etc/containerd/certs.d`, and a `10.3.100.105:10043` folder should exist there.

Result on 2026-12-01: pass.

- Command 1 printed `Pong`.
- `config_path = "/etc/containerd/certs.d"` is set. `10.3.100.105:10043/hosts.toml` points at `ca.crt` in the same folder and allows `pull`, `resolve` and `push`. ZStack also configured `10.3.100.103:7711`, `10.3.100.104:7701` and `docker.io`.
- `crictl pull` succeeded with image ID `sha256:69f3f324…`. The certificate lists 10.3.100.105 as an IP address, so TLS checks pass with ZStack's CA and no `skip_verify` is needed.
- The run used `crictl rmi` for command 4. That also deleted a second name for the same image, `172.31.12.251:10043/zstackio/inspection-scratch:latest`, which ZStack had on the node. No pod, Job or CronJob used it at the time. Restore it on the node with:

  ```bash
  crictl pull 10.3.100.105:10043/zstackio-market/inspection-scratch:latest
  ctr -n k8s.io images tag 10.3.100.105:10043/zstackio-market/inspection-scratch:latest 172.31.12.251:10043/zstackio/inspection-scratch:latest
  crictl images | grep inspection-scratch
  # expect both names with image ID 69f3f3243434…
  ```

#### 1b. Create the project and test with a pull secret

1. In the Harbor UI, create a private project `helpudoc`. Create two robot accounts, both set to never expire: `helpudoc-push` with Harbor permissions "Push Repository" and "Pull Repository" (for Jenkins and the copy in step 3), and `helpudoc-pull` with "Pull Repository" only (for pods). Harbor 2.6 has no permissions named "Push Artifact" or "Pull Artifact".
2. Copy `busybox:1.36` to `10.3.100.105:10043/helpudoc/busybox:1.36` from the laptop with `crane copy --insecure`. The laptop doesn't have ZStack's CA, so it needs `--insecure`. The node does have it.
3. Create Secret `harbor-pull` (docker-registry type, `helpudoc-pull` robot) in `helpudoc` and `helpudoc-sandbox`.
4. Run a test pod in `helpudoc` from that image with `harbor-pull`. Step 1a already showed that TLS works, so this test checks the private project and the robot login.

Test for step 1 (1b):

```bash
kubectl -n helpudoc run harbor-test --restart=Never \
  --image=10.3.100.105:10043/helpudoc/busybox:1.36 \
  --overrides='{"spec":{"imagePullSecrets":[{"name":"harbor-pull"}]}}' -- echo harbor-ok
kubectl -n helpudoc get pod harbor-test
kubectl -n helpudoc logs harbor-test
kubectl -n helpudoc delete pod harbor-test
```

- Red, before 1b: the pod stays in `ErrImagePull`, because the project, image and secret don't exist.
- Green, after 1b: the pod is `Completed` and the log prints `harbor-ok`.

Step 1a's test was the `crictl pull` above.

### 2. Argo CD

- Install the Helm chart `argo/argo-cd` with a pinned version and default values, in namespace `argocd`.
- Open the UI with `kubectl port-forward`. No Ingress, since there's no DNS or TLS yet (U5 in [zaku_steps.md](zaku_steps.md)).
- Add the GitHub repo in Argo CD with a read-only token, if the repo is private.

New file `infra/zaku/cicd/argocd/application.yaml`, an `Application` named `helpudoc-zaku`:

- source: `plc1220/HelpUDoc`, path `infra/zaku/k8s`, `targetRevision: chore/zaku-cicd`
- destination: the in-cluster API server, namespace `helpudoc`
- no `syncPolicy.automated` at first

The first sync is manual. The diff should be empty, because git and the cluster both use the GCR images. Argo CD only adopts the objects, and no pod restarts. Then turn on `automated: {}`, with prune and self-heal off. Without prune, deleting a file from git doesn't delete the object from the cluster. Without self-heal, a hand `kubectl` change stays until the next git change.

Argo CD ignores objects that aren't in git. `helpudoc-config`, `helpudoc-secrets`, `zaku-registry-pull`, `harbor-pull` and `secret-edge` stay as they are.

`infra/zaku/cicd/` sits outside `infra/zaku/k8s`, so Argo CD doesn't apply the Jenkinsfile or its own Application.

Test for step 2:

```bash
kubectl -n argocd get application helpudoc-zaku \
  -o jsonpath='{.status.sync.status} {.status.health.status}{"\n"}'
kubectl -n helpudoc get pods
```

- Red, before: `applications.argoproj.io "helpudoc-zaku" not found`, or `the server doesn't have a resource type` before Argo CD is installed.
- Green, after the first sync: `Synced Healthy`, and the app pods keep the names and ages they had before the sync.

### 3. Switch the app to Harbor

No rebuild. Copy the four images that run today from GCR to Harbor with `crane copy`, keeping tag `c5108e6f6ad8ac36022f796feea6e207b4273826`: `helpudoc-backend`, `helpudoc-frontend`, `helpudoc-agent`, `helpudoc-inline-sandbox`.

Then make one commit on `chore/zaku-cicd` with only these changes:

- `50-app.yaml`, `60-frontend.yaml`, `52-daily-reflection-cron.yaml`: change `gcr.io/my-rd-coe-demo-gen-ai/helpudoc-` to `10.3.100.105:10043/helpudoc/helpudoc-`. That's 8 refs, including the `HELPUDOC_INLINE_SANDBOX_IMAGE` value at `50-app.yaml:739`.
- `49-skill-sandbox.yaml:221`: change the admission policy's `startsWith('gcr.io/my-rd-coe-demo-gen-ai/helpudoc-inline-sandbox:')` to the Harbor prefix. If this line is missed, the policy rejects every sandbox Job.
- `00-namespace.yaml:13` and `49-skill-sandbox.yaml:7,47`: add `harbor-pull` next to `zaku-registry-pull`.

Argo CD applies the commit. It's the first change that goes through Argo CD.

Test for step 3:

```bash
{ kubectl -n helpudoc get deploy,cronjob -o yaml
  kubectl get validatingadmissionpolicy helpudoc-inline-sandbox-jobs -o yaml
} | grep -c 'gcr.io/my-rd-coe-demo-gen-ai/helpudoc'
kubectl -n helpudoc rollout status deploy/helpudoc-app --timeout=10m
```

- Red, before: the count is above 0.
- Green, after: the count is `0`, and the rollout finishes with `successfully rolled out`.

### 4. Jenkins

New file `infra/zaku/cicd/jenkins/values.yaml` for the `jenkins/jenkins` Helm chart. Its only setting is `persistence.storageClass: edge-lvm`. `edge-lvm` isn't the default StorageClass, so without this setting the controller PVC stays Pending. The chart already includes the Kubernetes, Git, Pipeline and Credentials Binding plugins.

New file `infra/zaku/cicd/jenkins/buildkitd-config.yaml`, a ConfigMap in `jenkins` with a `buildkitd.toml` and ZStack's CA (a copy of `/etc/containerd/certs.d/10.3.100.105:10043/ca.crt` from the node). `buildkitd.toml` sets `ca = [...]` for `10.3.100.105:10043`, so BuildKit checks Harbor's certificate the same way containerd does.

You create these secrets and credentials by hand. They don't go in git.

- Secret `harbor-push` in `jenkins`, docker-registry type, `helpudoc-push` robot. The build container mounts it as its docker config.
- Secret `harbor-pull` in `jenkins`, for the smoke-test pods.
- Jenkins credential `github-helpudoc`, a GitHub fine-grained token with Contents read and write on `plc1220/HelpUDoc`. The senior has to issue it or add a bot account.
- Jenkins credential `vite-google-client-id`, the value of `GOOGLE_OAUTH_CLIENT_ID` from `env/prod/config.env`.

Create the pipeline job once in the Jenkins UI as "Pipeline script from SCM":

| Setting | Value |
|---|---|
| Repo | `plc1220/HelpUDoc` |
| Branch | `chore/zaku-cicd` |
| Script path | `infra/zaku/cicd/Jenkinsfile` |
| Poll SCM | `H/5 * * * *` |
| Excluded regions | `infra/zaku/k8s/.*` |

New file `infra/zaku/cicd/Jenkinsfile`. It follows the build step of `deploy-gke.yml` with the registry swapped.

- The agent pod has one `moby/buildkit:rootless` container, with seccomp and AppArmor set to `Unconfined`, which rootless BuildKit needs. It mounts `harbor-push` and the buildkitd ConfigMap. If rootless fails on zaku's kernel, switch to the privileged image.
- `TAG = GIT_COMMIT`, `REG = 10.3.100.105:10043/helpudoc`.
- Four parallel `buildctl-daemonless.sh build` calls use the same Dockerfiles and build args as GKE:
  - `backend/Dockerfile.gke` to `helpudoc-backend`
  - `frontend/Dockerfile.gke` to `helpudoc-frontend`, with `VITE_GOOGLE_CLIENT_ID` and `VITE_AUTH_MODE=hybrid`
  - `agent/Dockerfile.gke` to `helpudoc-agent`, with `GIT_COMMIT` and `TARGETARCH=amd64`
  - `agent/Dockerfile.sandbox` to `helpudoc-inline-sandbox`
- The layer cache goes through `--export-cache/--import-cache type=registry,ref=$REG/buildcache-<name>`, as GKE does with GCR.
- Smoke stage: a pod from the new agent image runs `agent/scripts/smoke_import.py`, `officecli --version`, `smoke_officecli.py` and `smoke_office_preview.py`. A pod from the new sandbox image runs the `docx` import check. GKE runs the same checks.
- Bump stage: `sed` replaces `$REG/helpudoc-<name>:<old>` with `:<TAG>` in `50-app.yaml`, `60-frontend.yaml` and `52-daily-reflection-cron.yaml`. Jenkins commits `chore(zaku): deploy <short sha>` and pushes. If someone pushed first, it runs `git pull --rebase` and retries up to 3 times.

Test for step 4, end to end. Push a small commit that changes a file outside `infra/zaku/k8s`, then:

```bash
git rev-parse HEAD     # the commit you pushed
kubectl -n helpudoc get deploy helpudoc-app \
  -o jsonpath='{.spec.template.spec.containers[?(@.name=="agent")].image}{"\n"}'
```

- Red, right after the push: the tag is not the new commit SHA.
- Green, within about 15 min (poll, build, Argo CD poll): the image ends with `:<the new commit SHA>`, and Jenkins started no second build from its own bump commit.

### 5. Clean up

Once nothing pulls from GCR, remove `zaku-registry-pull` from `00-namespace.yaml` and `49-skill-sandbox.yaml`.

After `chore/zaku-cicd` merges to `master`, set `targetRevision` in the Application and the branch in the Jenkins job to `master`. Jenkins keeps the same token.

Test for step 5:

```bash
kubectl -n helpudoc get sa default -o jsonpath='{.imagePullSecrets[*].name}{"\n"}'
```

- Red, before: `zaku-registry-pull harbor-pull`.
- Green, after: `harbor-pull`.

## Files

| File | Change | Step |
|---|---|---|
| `infra/zaku/cicd/argocd/application.yaml` | New | 2 |
| `infra/zaku/k8s/50-app.yaml`, `60-frontend.yaml`, `52-daily-reflection-cron.yaml` | Registry prefix, then tags from Jenkins | 3, 4 |
| `infra/zaku/k8s/49-skill-sandbox.yaml` | Admission prefix, pull secret | 3, 5 |
| `infra/zaku/k8s/00-namespace.yaml` | Pull secret | 3, 5 |
| `infra/zaku/cicd/jenkins/values.yaml` | New | 4 |
| `infra/zaku/cicd/jenkins/buildkitd-config.yaml` | New | 4 |
| `infra/zaku/cicd/Jenkinsfile` | New | 4 |
| `infra/zaku/README.md` | New. Day-to-day operation: chart versions, hand-made secrets, Jenkins job settings, rollback, opening each UI | 4 |
| `docs/zaku_steps.md` | Fix the Registry row and decision, link step 8 to this doc, add open items for the Harbor certificate and the GitHub token | 1 |

## Asks for other people

| Who | Ask | Blocks |
|---|---|---|
| Senior | Approval to move zaku off GCR | Step 3 |
| Senior | A GitHub token with write access to `plc1220/HelpUDoc` for Jenkins | Step 4 |

## BACKLOG

Progress log, updated at the end of every step. Nothing is committed yet.

| Step | Status | Date |
|---|---|---|
| 0. Branch and plan | Done | 2026-12-01 |
| 1. Harbor gate | Done | 2026-12-01 |
| 2. Argo CD | To do | |
| 3. Switch to Harbor | To do | |
| 4. Jenkins | To do | |
| 5. Clean up | To do | |

### Step 0. Branch and plan (done 2026-12-01)

Changes:

- Created branch `chore/zaku-cicd` from `chore/adapt-zaku`. It exists only on the laptop. `chore/adapt-zaku` was 10 commits ahead of `origin`, so the new branch includes those commits. The uncommitted `docs/zaku_steps.md` edit and the untracked docs came along unchanged.
- Created this doc.

Test: none. This step changed docs only.

Notes:

- Push `chore/zaku-cicd` to GitHub before step 2. Argo CD and Jenkins read from GitHub.

### Step 1. Harbor gate (done 2026-12-01)

Changes:

- Repo: `docs/zaku_steps.md` now says GCR is still in use and the move to Harbor lives here. Its Registry row, Registry decision and step 8 point to this doc.
- Node: no lasting change. The test added and removed an image name, and a ZStack image name was restored (see notes).
- Harbor: private project `helpudoc`. Robot `robot$helpudoc+helpudoc-push` with Push Repository and Pull Repository. Robot `robot$helpudoc+helpudoc-pull` with Pull Repository. Both never expire. Their secrets are on the laptop in `~/.secrets/harbor-helpudoc-push.json` and `~/.secrets/harbor-helpudoc-pull.json`. Image `helpudoc/busybox:1.36`, copied from Docker Hub with every platform.
- Cluster: Secret `harbor-pull` (type `kubernetes.io/dockerconfigjson`, user `robot$helpudoc+helpudoc-pull`) in `helpudoc` and `helpudoc-sandbox`. No service account uses it yet. Step 3 adds it.

Test 1a: `crictl pull 10.3.100.105:10043/zstackio-market/inspection-scratch:latest` on the node. It passed on the first run, so there was no red. ZStack had set up containerd for Harbor before this work started.

Test 1b: the `harbor-test` pod from `10.3.100.105:10043/helpudoc/busybox:1.36` with `harbor-pull`. Green: `Completed` in 21 s, log `harbor-ok`, pod deleted afterwards. The red run before 1b wasn't recorded.

Results:

- `/api/v2.0/ping` from the node printed `Pong`.
- containerd has `config_path = "/etc/containerd/certs.d"`. The `10.3.100.105:10043` folder holds `hosts.toml` (capabilities `pull`, `resolve`, `push`) and `ca.crt`.
- The pull succeeded with image ID `sha256:69f3f324…`.
- Harbor's certificate lists IP 10.3.100.105 (also 10.3.100.103, 127.0.0.1, 10.233.36.218, and DNS `localhost`, `zaku`).

Changes from the plan:

- ZStack's OK wasn't needed for the Harbor project and robots.
- The plan expected a certificate that doesn't match the IP, and a possible `x509` failure that needed ZStack. The certificate is valid for 10.3.100.105 under ZStack's CA, and containerd already trusts it. The ZStack ask for containerd trust is gone.
- Step 4 now gives BuildKit ZStack's CA instead of marking Harbor insecure.
- Command 4 of 1a changed from `crictl rmi` to `ctr -n k8s.io images rm`.

Notes:

- `crictl rmi` deleted the whole image, which included ZStack's name `172.31.12.251:10043/zstackio/inspection-scratch:latest`. No pod, Job or CronJob used it. It was restored the same day with `crictl pull` plus `ctr -n k8s.io images tag`. `crictl images` shows both names on image `69f3f32434348` (314 kB), as before.
- ZStack also configured containerd for `10.3.100.103:7711`, `10.3.100.104:7701` and `docker.io`.
- The laptop doesn't have ZStack's CA, so `crane` from the laptop needs `--insecure`.

Still to do in step 1:

- `crane copy` printed `UNAUTHORIZED ... library/busybox, action: pull` with `retrying without mount` for each layer. crane first asks Harbor to reuse a layer from a repo with the source's name (`library/busybox`). The push robot can't read Harbor's `library` project, so Harbor refuses, and crane uploads the layer normally. Harmless.
- Harbor 2.6 calls the robot permissions "Push Repository" and "Pull Repository", not "Push Artifact" and "Pull Artifact".
- We created the Harbor project and robots ourselves. ZStack's approval wasn't needed (decided 2026-12-01).
- The Harbor admin password comes from `kubectl -n harbor get secret harbor-core -o jsonpath='{.data.HARBOR_ADMIN_PASSWORD}' | base64 -d`.
