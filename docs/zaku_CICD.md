# Zaku CI/CD with Harbor, Jenkins and Argo CD

Working plan for automatic builds and deploys on zaku. Branch `chore/zaku-cicd`, created from `chore/adapt-zaku` on 2026-12-01. The deploy itself is in [zaku_steps.md](zaku_steps.md).

## Context

Zaku has no CI. The app images are pinned to `gcr.io/my-rd-coe-demo-gen-ai/helpudoc-*:c5108e6f…`. They change only when someone edits `infra/zaku/k8s` and runs `kubectl apply`.

The goal is a pipeline that runs entirely inside zaku. Jenkins builds the images from git, pushes them to Harbor, and writes the new tag into the manifests. Argo CD applies the manifests to the cluster.

## Decisions

| Topic | Decision | Date |
|---|---|---|
| Where Jenkins and Argo CD run | On zaku, in new namespaces `jenkins` and `argocd` | 2026-12-01 |
| Who builds images | Jenkins builds all four images from source and pushes them to Harbor. Zaku stops pulling app images from GCR. This replaces the "keep GCR" decision in [zaku_steps.md](zaku_steps.md). The senior approved it on 2026-12-02: zaku no longer pulls from GCR | 2026-12-02 |
| Config repo | No separate repo. Argo CD watches `infra/zaku/k8s` in `plc1220/HelpUDoc` | 2026-12-01 |
| Deploy branch | Argo CD watches branch `zaku-deploy`, which only Jenkins writes. Each commit there is `infra/zaku/k8s` from one source commit with the image tags filled in, so code and YAML go live together. Jenkins never commits to the source branch. Replaces the earlier plan of tag-bump commits on the source branch. Discussion: [zaku_deploy_branch_issue.md](zaku_deploy_branch_issue.md) | 2026-12-02 |
| Branch | All CI/CD work happens on `chore/zaku-cicd`, a branch from `chore/adapt-zaku`. Argo CD and Jenkins track it until it merges, then `master`. `master` has no branch protection, so Jenkins can push there. Push the branch to GitHub before step 2, because Argo CD and Jenkins read from GitHub, not from the laptop | 2026-12-01 |
| Order | Harbor, then Argo CD, then the switch to Harbor, then Jenkins | 2026-12-01 |
| Harbor CA | Not in git, because the repo is public. BuildKit gets it from the hand-made ConfigMap `buildkitd-config` in `jenkins`. Only `buildkitd.toml` is in git | 2026-12-03 |

## What exists today

Checked on 2026-12-01.

| Piece | State |
|---|---|
| Harbor | Runs in namespace `harbor`. ZStack installed it with Helm. Version v2.6.0, logins stored in Harbor's own database. Address `https://10.3.100.105:10043`, served through port 10043 of the nginx controller's LoadBalancer Service in `zstack-middleware`. The laptop reaches it. ZStack's own CA (CN `harbor-ca`, valid until 2126-10-19) signed the certificate, which has CN `*.myharbor.com` and covers IP 10.3.100.105. ZStack set containerd to trust that CA: `/etc/containerd/certs.d/10.3.100.105:10043/` holds `hosts.toml` and `ca.crt`, and the node pulls from Harbor (step 1a). ZStack's auto-injected Secret `secret-edge` holds a login for this host. No HelpUDoc pod pulls from Harbor yet |
| Jenkins | Not on zaku and not in the repo |
| Argo CD | Not on zaku (no `argoproj` CRDs) and not in the repo |
| Current CI | GitHub Actions `.github/workflows/deploy-gke.yml` builds into GCR with buildx and deploys to GKE only |
| Zaku manifests | `infra/zaku/k8s`, on `chore/adapt-zaku` and `chore/zaku-cicd`, not on `master` |
| Other registry | `10.3.100.104:7701` is ZStack's own mirror for system images. We don't use it |

## Target pipeline

```
push to chore/zaku-cicd (code, YAML, or both)
  -> Jenkins polls git every 5 min and takes the newest commit
  -> did any image input change since the live tag?
       yes: BuildKit builds backend, frontend, agent, inline-sandbox in parallel
            -> push to 10.3.100.105:10043/helpudoc/helpudoc-<name>:<git sha>
            -> smoke tests run in pods started from the new agent and sandbox images
       no:  reuse the live tag
  -> Jenkins copies infra/zaku/k8s from that commit, fills in the tags,
     commits to zaku-deploy and pushes (nothing to commit: no deploy)
  -> Argo CD sees the commit (polls every 3 min) and syncs it to the cluster
```

Image inputs are the folders the Dockerfiles copy from: `backend`, `frontend`, `agent`, `packages`, `skills`, `plugins`, and `.dockerignore`.

Jenkins polls because GitHub can't send webhooks into zaku's private network.

The build uses BuildKit because three Dockerfiles use `RUN --mount=type=cache` (`backend/Dockerfile.gke:13`, `frontend/Dockerfile.gke:7`, `agent/Dockerfile.gke:50`). Kaniko doesn't support that flag, and the Kaniko project was archived in 2025.

## Why Jenkins commits to git

Argo CD only reads git. It makes the cluster match the YAML in `infra/zaku/k8s` and takes no orders from Jenkins. So the only way for Jenkins to deploy a new tag is to put the tag in YAML, commit, and push.

Jenkins commits to `zaku-deploy`, not to the branch people push to. If Argo CD watched the source branch, a commit with code and YAML would go live in two halves: Argo CD would apply the YAML within 3 minutes with the old images, and the new images about 15 minutes later, when Jenkins' tag commit arrived. Old code would run with new YAML in between, and `helpudoc-app` would restart twice. With the deploy branch, Jenkins writes the YAML and the tags in one commit, after the images pass the smoke test.

Other effects:

- Jenkins never pushes to the source branch, so the laptop never falls behind it and nobody needs `git pull --rebase` after a deploy.
- No build loops, so the job needs no excluded regions. A docs-only commit runs Jenkins for about a minute and commits nothing.
- YAML-only changes go through Jenkins too. They take up to about 9 minutes (5 min poll, about 1 min run, 3 min Argo CD poll) instead of 3.
- The tags in `infra/zaku/k8s` on the source branch stop changing. `zaku-deploy` holds the live tags.
- Each commit on `zaku-deploy` is one state that ran on zaku. Its message names the source commit and the image tag.

Reading the repo works without a login if the repo is public, but GitHub always requires one for a push. Jenkins needs a GitHub token with write access to `plc1220/HelpUDoc`. Without it, Jenkins still builds and pushes images, but nothing gets deployed.

If Jenkins is down, the emergency path is a hand commit to `zaku-deploy` from the laptop. Make the same change on the source branch too, or Jenkins' next deploy undoes it.

## Who does what

You run every command that changes the cluster. Claude writes the files, gives one command group per step with the expected output, and checks the pasted output.

From 2026-12-02, cluster commands run on the Linux jumphost `llm-jumphost-instance` (user `cmuser`, kube context `admin@management-cluster`, same API server as the laptop's `zaku` context). The laptop no longer reaches the cluster API. Git commits and pushes still happen on the laptop. The jumphost has no `brew` and no copy of the repo, so it reads repo files from `raw.githubusercontent.com` at a pushed commit sha.

## Sequence

Each step works without the next one and has its own rollback.

| # | Step | Changes the running app? | Rollback |
|---|---|---|---|
| 1 | Harbor gate | No | Delete the test pod and image |
| 2 | Argo CD, adopting the current GCR state | No, the sync shows no diff | `helm uninstall`, with the Application's cascade delete off |
| 3 | Switch the app to Harbor through Argo CD | Yes, same image tag from a new registry | `git revert` the switch commit |
| 4 | Jenkins | Yes, new builds | `git revert` the latest commit on `zaku-deploy`. To undo the switch itself, apply the Application with `targetRevision: chore/zaku-cicd` |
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

Commands, run from the laptop on 2026-12-01:

```bash
# Harbor admin password (prints to the terminal only)
kubectl -n harbor get secret harbor-core -o jsonpath='{.data.HARBOR_ADMIN_PASSWORD}' | base64 -d; echo
```

In the browser at `https://10.3.100.105:10043` (click through the certificate warning), log in as `admin`:

- Projects, New Project: name `helpudoc`, Public unchecked, storage quota `-1`, proxy cache off.
- Projects, helpudoc, Robot Accounts, New Robot Account: `helpudoc-push`, expiration Never, permissions Push Repository and Pull Repository. Export the secret to `~/.secrets/harbor-helpudoc-push.json`.
- Same for `helpudoc-pull`, expiration Never, permission Pull Repository only. Export to `~/.secrets/harbor-helpudoc-pull.json`.

```bash
brew install crane

read -rs HARBOR_PUSH_SECRET      # paste the helpudoc-push secret, press Enter
echo "$HARBOR_PUSH_SECRET" | crane auth login 10.3.100.105:10043 \
  -u 'robot$helpudoc+helpudoc-push' --password-stdin
crane copy --insecure docker.io/library/busybox:1.36 10.3.100.105:10043/helpudoc/busybox:1.36
crane ls --insecure 10.3.100.105:10043/helpudoc/busybox      # expect: 1.36

read -rs HARBOR_PULL_SECRET      # paste the helpudoc-pull secret, press Enter
for ns in helpudoc helpudoc-sandbox; do
  kubectl -n "$ns" create secret docker-registry harbor-pull \
    --docker-server=10.3.100.105:10043 \
    --docker-username='robot$helpudoc+helpudoc-pull' \
    --docker-password="$HARBOR_PULL_SECRET"
done
unset HARBOR_PULL_SECRET HARBOR_PUSH_SECRET
```

Keep the single quotes around the robot names. `$` means something to the shell.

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

- Install the Helm chart `argo/argo-cd` version `10.20.2` (Argo CD `v3.6.3`, released 2026-11-30) with default values, release name `argocd`, in namespace `argocd`. Helm records the release, so `helm upgrade`, `helm rollback` and `helm uninstall` work on all of Argo CD's objects at once. Jenkins in step 4 uses Helm too.
- Open the UI with `kubectl port-forward`. No Ingress, since there's no DNS or TLS yet (U5 in [zaku_steps.md](zaku_steps.md)).
- No GitHub token needed. The repo is public (checked 2026-12-01 with an anonymous `git ls-remote`).

New file `infra/zaku/cicd/argocd/application.yaml`, an `Application` named `helpudoc-zaku`:

- source: `plc1220/HelpUDoc`, path `infra/zaku/k8s`, `targetRevision: chore/zaku-cicd`
- destination: the in-cluster API server, namespace `helpudoc`
- `directory.exclude: 52-daily-reflection-cron.yaml`, so Argo CD leaves the CronJob alone until `zaku_steps.md` step 7 (hand run, timezone check). To add it later: delete the `exclude` line, commit, push, and apply the Application again. Then start one run with `kubectl -n helpudoc create job reflection-test --from=cronjob/helpudoc-daily-reflection` and check it, well before the 00:15 schedule.
- no `syncPolicy.automated` at first

Before installing Argo CD, compare git with the cluster: `kubectl diff -f infra/zaku/k8s/` (a dry run, changes nothing). On 2026-12-01 it showed `helpudoc-app` with two committed changes never applied (`ZENOVA_API_KEY`, and keepalives on `AGENT_STORE_DATABASE_URL`), the CronJob never created, and two NetworkPolicies that differ only in how an empty `egress` list is written. Decision: apply `50-app.yaml` by hand first (one app restart, about 3 min down), so Argo CD's first sync changes nothing that matters.

The first sync is manual. Argo CD only adopts the objects, and no pod restarts. Then turn on `automated: {}`, with prune and self-heal off. Without prune, deleting a file from git doesn't delete the object from the cluster. Without self-heal, a hand `kubectl` change stays until the next git change.

Argo CD ignores objects that aren't in git. `helpudoc-config`, `helpudoc-secrets`, `zaku-registry-pull`, `harbor-pull` and `secret-edge` stay as they are.

`infra/zaku/cicd/` sits outside `infra/zaku/k8s`, so Argo CD doesn't apply the Jenkinsfile or its own Application.

Groups A to D ran on 2026-12-01 from the laptop, in the repo folder on `chore/zaku-cicd`. Group E ran on 2026-12-02, split between the laptop (git) and the jumphost (kubectl).

A. Compare git with the cluster, then apply the app changes git has and the cluster doesn't (the app restarts once):

```bash
kubectl diff -f infra/zaku/k8s/      # dry run, changes nothing
kubectl apply -f infra/zaku/k8s/50-app.yaml
kubectl -n helpudoc rollout status deploy/helpudoc-app --timeout=10m
kubectl -n helpudoc get pods -l app=helpudoc-app      # expect 4/4 Running
kubectl -n helpudoc run smoke --rm -it --restart=Never --image=curlimages/curl:8.5.0 -- \
  curl -fsS http://backend.helpudoc.svc.cluster.local:3000/api/health
```

B. Install Helm and Argo CD. Let `helm install` finish on its own. Ctrl-C leaves a `failed` release, which needs `helm uninstall argocd -n argocd` before trying again.

```bash
brew install helm
helm repo add argo https://argoproj.github.io/argo-helm
helm repo update argo
helm search repo argo/argo-cd --version 10.20.2
helm install argocd argo/argo-cd --version 10.20.2 -n argocd --create-namespace
kubectl -n argocd wait --for=condition=Available deploy --all --timeout=10m
kubectl -n argocd rollout status sts/argocd-application-controller --timeout=10m
kubectl -n argocd get pods      # expect 7 pods Running, redis-secret-init Completed
```

C. Create the Application without automatic sync, and list what Argo CD sees as different. Before C, `application.yaml` must not have the `syncPolicy` block. On 2026-12-01 the file had no `syncPolicy` yet when C ran.

```bash
kubectl -n helpudoc get pods -o custom-columns=NAME:.metadata.name,START:.status.startTime --no-headers
kubectl apply -f infra/zaku/cicd/argocd/application.yaml
sleep 30
kubectl -n argocd get applications.argoproj.io helpudoc-zaku \
  -o jsonpath='{.status.sync.status} {.status.health.status}{"\n"}'
kubectl -n argocd get applications.argoproj.io helpudoc-zaku \
  -o jsonpath='{range .status.resources[?(@.status=="OutOfSync")]}{.kind} {.namespace}/{.name}{"\n"}{end}'
```

D. First sync from the UI:

```bash
# second terminal, leave running
kubectl -n argocd port-forward svc/argocd-server 8080:443
# first terminal: admin password
kubectl -n argocd get secret argocd-initial-admin-secret -o jsonpath='{.data.password}' | base64 -d; echo
```

Open `https://localhost:8080`, log in as `admin`, open `helpudoc-zaku`, click APP DIFF and tick Compact diff. The only change on each object should be the added annotation `argocd.argoproj.io/tracking-id`. Then click SYNC, leave every option unticked, and click SYNCHRONIZE. Run the test below.

E. Turn on automatic sync. Push first from the laptop, because the jumphost reads the file from GitHub:

```bash
# laptop
git add infra/zaku/cicd/argocd/application.yaml
git commit -m "feat: add ArgoCD application for infra/zaku/k8s"
git push
git rev-parse HEAD

# jumphost
SHA=<sha from git rev-parse HEAD>
kubectl apply -f "https://raw.githubusercontent.com/plc1220/HelpUDoc/$SHA/infra/zaku/cicd/argocd/application.yaml"
kubectl -n argocd get applications.argoproj.io helpudoc-zaku -o jsonpath='{.spec.syncPolicy}{"\n"}'
# expect {"automated":{}}
kubectl -n argocd get applications.argoproj.io helpudoc-zaku \
  -o jsonpath='{.status.sync.status} {.status.health.status} {.status.sync.revision}{"\n"}'
# expect: Synced Healthy <SHA>
```

The URL uses the commit sha instead of the branch name, because GitHub's raw file server can return a cached older copy of a branch URL for a few minutes.

The commit in E only touches `infra/zaku/cicd/`, which Argo CD doesn't deploy. Argo CD moves to the new commit and changes nothing on the cluster.

Test for step 2:

```bash
kubectl -n argocd get applications.argoproj.io helpudoc-zaku \
  -o jsonpath='{.status.sync.status} {.status.health.status}{"\n"}'
kubectl -n helpudoc get pods -o custom-columns=NAME:.metadata.name,START:.status.startTime
```

Use the full name `applications.argoproj.io`. Zaku also has ZStack's `applications.app.k8s.io`, and a plain `kubectl get application` finds that one and answers `NotFound`.

- Red, before: `applications.argoproj.io "helpudoc-zaku" not found`, or `the server doesn't have a resource type` before Argo CD is installed.
- Green, after the first sync: `Synced Healthy`, and the app pods keep the names and ages they had before the sync.

### 3. Switch the app to Harbor

No rebuild. Copy the four images that run today from GCR to Harbor with `crane copy`, keeping tag `c5108e6f6ad8ac36022f796feea6e207b4273826`: `helpudoc-backend`, `helpudoc-frontend`, `helpudoc-agent`, `helpudoc-inline-sandbox`.

Then make one commit on `chore/zaku-cicd` with only these changes:

- `50-app.yaml`, `60-frontend.yaml`, `52-daily-reflection-cron.yaml`: change `gcr.io/my-rd-coe-demo-gen-ai/helpudoc-` to `10.3.100.105:10043/helpudoc/helpudoc-`. That's 9 refs, including the `HELPUDOC_INLINE_SANDBOX_IMAGE` value at `50-app.yaml:739`.
- `49-skill-sandbox.yaml:221`: change the admission policy's `startsWith('gcr.io/my-rd-coe-demo-gen-ai/helpudoc-inline-sandbox:')` to the Harbor prefix. If this line is missed, the policy rejects every sandbox Job.
- `00-namespace.yaml:13` and `49-skill-sandbox.yaml:7,47`: add `harbor-pull` next to `zaku-registry-pull`.

Argo CD applies the commit. It's the first change that goes through Argo CD. Push the commit only after the four images are in Harbor, because Argo CD deploys it within about 3 minutes. `helpudoc-app` uses the `Recreate` strategy, so the app is down for about 3 minutes while the new pod starts.

Argo CD applies ServiceAccounts before Deployments in the same sync, so the new pods start with `harbor-pull` already on their ServiceAccount.

Commands. The jumphost has no `crane` and no `gcloud`. It reads GCR with the cluster's own `zaku-registry-pull` Secret, which already pulls these images today.

A. On the jumphost: install `crane` in `~/bin`, check Harbor, and run the red test.

```bash
uname -m      # expect x86_64
mkdir -p ~/bin
curl -fsSL https://github.com/google/go-containerregistry/releases/latest/download/go-containerregistry_Linux_x86_64.tar.gz \
  | tar -xz -C ~/bin crane
~/bin/crane version
curl -sk https://10.3.100.105:10043/api/v2.0/ping; echo      # expect: Pong
kubectl -n helpudoc get secret zaku-registry-pull -o jsonpath='{.data.\.dockerconfigjson}' | base64 -d \
  | python3 -c 'import json,sys; print(*json.load(sys.stdin)["auths"])'      # registry names only, expect gcr.io
{ kubectl -n helpudoc get deploy,cronjob -o yaml
  kubectl get validatingadmissionpolicy helpudoc-inline-sandbox-jobs -o yaml
} | grep -c 'gcr.io/my-rd-coe-demo-gen-ai/helpudoc'      # red: above 0
```

B. On the jumphost: copy the four images and check that the digests match. `crane` reads logins from `$DOCKER_CONFIG/config.json`, so a temporary folder keeps both logins out of `~/.docker`.

```bash
export DOCKER_CONFIG=$(mktemp -d)
kubectl -n helpudoc get secret zaku-registry-pull -o jsonpath='{.data.\.dockerconfigjson}' | base64 -d > "$DOCKER_CONFIG/config.json"
read -rs HARBOR_PUSH_SECRET      # paste the helpudoc-push secret from ~/.secrets/harbor-helpudoc-push.json on the laptop, press Enter
echo "$HARBOR_PUSH_SECRET" | ~/bin/crane auth login 10.3.100.105:10043 \
  -u 'robot$helpudoc+helpudoc-push' --password-stdin

TAG=c5108e6f6ad8ac36022f796feea6e207b4273826
for n in backend frontend agent inline-sandbox; do
  ~/bin/crane copy --insecure --platform linux/amd64 gcr.io/my-rd-coe-demo-gen-ai/helpudoc-$n:$TAG 10.3.100.105:10043/helpudoc/helpudoc-$n:$TAG
done
for n in backend frontend agent inline-sandbox; do
  echo "$n $(~/bin/crane digest --platform linux/amd64 gcr.io/my-rd-coe-demo-gen-ai/helpudoc-$n:$TAG) $(~/bin/crane digest --insecure 10.3.100.105:10043/helpudoc/helpudoc-$n:$TAG)"
done      # expect two identical digests on each line

rm -rf "$DOCKER_CONFIG"; unset DOCKER_CONFIG HARBOR_PUSH_SECRET
```

The jumphost doesn't have ZStack's CA, so the Harbor side needs `--insecure`, as on the laptop in step 1b.

`--platform linux/amd64` copies only the image and leaves out the BuildKit attestation manifest in each GCR index. Without it, crane fails on Harbor 2.6 (see the step 3 BACKLOG entry).

C. On the laptop: commit the docs and the switch separately, so `git revert` of the switch commit leaves the docs alone. Push both. Then on the jumphost, run the test below about 3 minutes later.

```bash
git add docs/zaku_CICD.md docs/handoff_zaku_CICD.md
git commit -m "docs(zaku): record CI/CD steps 1 and 2"
git add infra/zaku/k8s/00-namespace.yaml infra/zaku/k8s/49-skill-sandbox.yaml infra/zaku/k8s/50-app.yaml \
  infra/zaku/k8s/52-daily-reflection-cron.yaml infra/zaku/k8s/60-frontend.yaml
git commit -m "chore(zaku): pull app images from Harbor"
git push
```

Rollback: `git revert` the switch commit and push. Argo CD puts the GCR image names back.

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

The GitHub token comes later, so step 4 has two parts. In 4a, Jenkins builds, pushes and smoke-tests the images and deploys nothing. Argo CD keeps watching `chore/zaku-cicd`. In 4b, the token arrives, Argo CD moves to `zaku-deploy`, and Jenkins starts writing it.

Files:

- `infra/zaku/cicd/jenkins/values.yaml`, values for the `jenkins/jenkins` Helm chart `5.14.8` (Jenkins 2.580.3). Its only setting is `persistence.storageClass: edge-lvm`. `edge-lvm` isn't the default StorageClass, so without this setting the controller PVC stays Pending. The chart's default plugins (Kubernetes, Pipeline, Git, Configuration as Code) bring in Credentials Binding too.
- `infra/zaku/cicd/jenkins/buildkitd.toml` sets `ca = [...]` for `10.3.100.105:10043`, so BuildKit checks Harbor's certificate the same way containerd does. It goes into a hand-made ConfigMap `buildkitd-config` in `jenkins`, together with ZStack's CA `harbor-ca.crt` (a copy of `/etc/containerd/certs.d/10.3.100.105:10043/ca.crt` from the node). The CA stays out of git, decided 2026-12-03. The laptop keeps a copy in `~/.secrets/harbor-ca.crt`.
- `infra/zaku/cicd/Jenkinsfile`, a scripted pipeline. It follows the build step of `deploy-gke.yml` with the registry swapped.
- `infra/zaku/cicd/argocd/application.yaml`, `targetRevision: zaku-deploy`. Applied in 4b group C, not before.

What the Jenkinsfile does:

- Decide stage: checks out the newest commit on the source branch (`src`). Reads the live tag from the backend image in `50-app.yaml` on `zaku-deploy`. If `git diff` shows no change to the image inputs between the live tag and `src`, the run reuses the live tag and skips the build and smoke stages. Otherwise the tag is `src`. It builds when `zaku-deploy` doesn't exist yet, when the live tag's commit isn't in the checkout, or when the build parameter `FORCE_BUILD` is ticked. Tick it after a Jenkinsfile change to the build itself, because the Jenkinsfile isn't an image input.
- Build pod: one `moby/buildkit:v0.35.1-rootless` container next to Jenkins' own `jnlp` container. The BuildKit daemon is the container's main process, with `--oci-worker-no-process-sandbox` and seccomp `Unconfined`, which rootless BuildKit needs. The zaku node runs EL8, which has no AppArmor, so there's no AppArmor setting. The container mounts `harbor-push` as its Docker config and the `buildkitd-config` ConfigMap. `SSL_CERT_DIR=/etc/ssl/certs:/etc/buildkit` makes `buildctl` trust `harbor-ca.crt` too, because `buildctl` fetches Harbor's login token itself and doesn't read `buildkitd.toml`. If rootless fails on zaku's kernel, switch to the privileged image.
- `TAG` is `src` when building, `REG` is `10.3.100.105:10043/helpudoc`.
- Four parallel `buildctl build` calls against that daemon, with the same Dockerfiles and build args as GKE, all for `linux/amd64`:
  - `backend/Dockerfile.gke` to `helpudoc-backend`
  - `frontend/Dockerfile.gke` to `helpudoc-frontend`, with `VITE_GOOGLE_CLIENT_ID` and `VITE_AUTH_MODE=hybrid`
  - `agent/Dockerfile.gke` to `helpudoc-agent`, with `GIT_COMMIT`. BuildKit sets `TARGETARCH=amd64` from the platform.
  - `agent/Dockerfile.sandbox` to `helpudoc-inline-sandbox`
- No `--opt attest:provenance` or `--opt attest:sbom` flags. `buildctl` adds attestation manifests only when asked. (`docker buildx` adds provenance by default, and that is where the GCR attestations came from.) Harbor 2.6 has no OCI referrers API, so pushing an attestation manifest there fails (step 3 BACKLOG).
- The layer cache goes to `$REG/helpudoc-buildcache-<name>:buildcache`, the same names GKE uses in GCR. The export uses `image-manifest=true` so Harbor stores it as a plain OCI image, and `ignore-error=true` so a cache failure doesn't fail the build.
- Smoke stage: a second pod runs the new agent and sandbox images with `sleep infinity`, pulling with `harbor-pull`. The agent container runs `smoke_import.py`, `officecli --version`, `smoke_officecli.py` and `smoke_office_preview.py`. The sandbox container runs the `docx` import check. GKE runs the same checks.
- Write stage, only when `WRITE_DEPLOY = true` at the top of the Jenkinsfile: a third pod fetches `zaku-deploy`, replaces its `infra/zaku/k8s` with the folder from `src`, and `sed` sets the 40-character tag after `$REG/helpudoc-<name>:` in every file. If nothing differs from `zaku-deploy`, it stops. Otherwise it commits `deploy <short src>` as `zaku-jenkins`, with the full source sha and the image tag in the message, and pushes. A failed build or smoke test ends the run before this stage, so nothing from `src` goes live, its YAML included.
- `disableConcurrentBuilds()`, so only one run at a time. Commits pushed during a run wait, and the next run deploys the newest of them, which contains all of them.
- The poll trigger `H/5 * * * *` is in the Jenkinsfile's `properties()`. That call replaces the job's settings on every run, so a trigger set in the UI would disappear after the first run.

You create these secrets and credentials by hand. They don't go in git.

- ConfigMap `buildkitd-config` in `jenkins`, with `buildkitd.toml` from git and `harbor-ca.crt` from the node. The build container mounts it at `/etc/buildkit`.
- Secret `harbor-push` in `jenkins`, docker-registry type, `helpudoc-push` robot. The build container mounts it as its Docker config.
- Secret `harbor-pull` in `jenkins`, docker-registry type, `helpudoc-pull` robot, for the smoke-test pod.
- Jenkins credential `vite-google-client-id`, kind "Secret text", the value of `GOOGLE_OAUTH_CLIENT_ID` from `env/prod/config.env`.
- Jenkins credential `github-helpudoc` (4b), kind "Username with password": a GitHub account name as the username and a fine-grained token with Contents read and write on `plc1220/HelpUDoc` as the password. The senior has to issue it or add a bot account. Jenkins pushes only to `zaku-deploy`, but a fine-grained token can't be limited to one branch.

Create the pipeline job once in the Jenkins UI: New Item, name `helpudoc-zaku`, type Pipeline. The trigger and the `FORCE_BUILD` parameter come from the Jenkinsfile, so leave Triggers empty.

| Setting | Value |
|---|---|
| Pipeline definition | Pipeline script from SCM, SCM Git |
| Repository URL | `https://github.com/plc1220/HelpUDoc.git`, no credentials |
| Branch Specifier | `*/chore/zaku-cicd` |
| Script Path | `infra/zaku/cicd/Jenkinsfile` |

If a build stops with `Scripts not permitted to use method ...`, approve the method under Manage Jenkins, In-process Script Approval, and run the build again.

#### 4a. Jenkins without deploys

Commands. Cluster commands run on the jumphost. Git runs on the laptop.

A. Copy ZStack's CA. On the zaku node as root:

```bash
cat /etc/containerd/certs.d/10.3.100.105:10043/ca.crt
```

Save it on the laptop as `~/.secrets/harbor-ca.crt`, not in the repo. On the jumphost, check for Helm:

```bash
which helm && helm version
```

B. On the laptop: commit and push the Jenkins files, so the jumphost and Jenkins can read them from GitHub. This commit doesn't touch `infra/zaku/k8s`, so Argo CD changes nothing.

C. On the jumphost: install Helm if it's missing, install Jenkins, create the two Harbor secrets and the ConfigMap.

```bash
SHA=<sha of the commit from B>
RAW=https://raw.githubusercontent.com/plc1220/HelpUDoc/$SHA/infra/zaku/cicd

# Helm into ~/bin, same version as the laptop (skip if group A found helm)
curl -fsSL https://get.helm.sh/helm-v4.3.2-linux-amd64.tar.gz | tar -xz --strip-components=1 -C ~/bin linux-amd64/helm
~/bin/helm version

~/bin/helm repo add jenkins https://charts.jenkins.io
~/bin/helm repo update jenkins
curl -fsSL "$RAW/jenkins/values.yaml" -o /tmp/jenkins-values.yaml
~/bin/helm install jenkins jenkins/jenkins --version 5.14.8 -n jenkins --create-namespace -f /tmp/jenkins-values.yaml
kubectl -n jenkins rollout status sts/jenkins --timeout=15m
kubectl -n jenkins get pods,pvc      # expect jenkins-0 2/2 Running, PVC Bound on edge-lvm

curl -fsSL "$RAW/jenkins/buildkitd.toml" -o /tmp/buildkitd.toml
cat > ~/harbor-ca.crt <<'EOF'
<paste ~/.secrets/harbor-ca.crt from the laptop>
EOF
openssl x509 -in ~/harbor-ca.crt -noout -subject      # expect CN = harbor-ca
kubectl -n jenkins create configmap buildkitd-config \
  --from-file=buildkitd.toml=/tmp/buildkitd.toml --from-file=harbor-ca.crt=$HOME/harbor-ca.crt

# harbor-pull: copy the working one from helpudoc (step 1b), so nothing is typed
kubectl -n helpudoc get secret harbor-pull -o jsonpath='{.data.\.dockerconfigjson}' | base64 -d > /tmp/pull.json
kubectl -n jenkins create secret generic harbor-pull --type=kubernetes.io/dockerconfigjson --from-file=.dockerconfigjson=/tmp/pull.json
rm /tmp/pull.json

# harbor-push: one $ per line
read -rs P      # paste the helpudoc-push secret, press Enter
U='robot$helpudoc+helpudoc-push'
kubectl -n jenkins create secret docker-registry harbor-push --docker-server=10.3.100.105:10043 \
  --docker-username="$U" \
  --docker-password="$P"
unset P U

# check: each line shows the registry, the robot name with its $, and the password length
for s in harbor-push harbor-pull; do
  kubectl -n jenkins get secret $s -o jsonpath='{.data.\.dockerconfigjson}' | base64 -d \
    | python3 -c 'import json,sys; [print(k, v["username"], len(v["password"])) for k,v in json.load(sys.stdin)["auths"].items()]'
done
kubectl -n jenkins get pods,pvc
kubectl -n jenkins get configmap/buildkitd-config secret/harbor-push secret/harbor-pull
```

A chat window that renders markdown can read two `$` on one line as a math formula and drop the `$` signs and the spaces between them. That happened on 2026-12-03 (see the BACKLOG). Check that the pasted command still has every `$` before pressing Enter.

Let `helm install` finish on its own, as with Argo CD.

D. Jenkins UI, credential and job:

```bash
kubectl -n jenkins get secret jenkins -o jsonpath='{.data.jenkins-admin-password}' | base64 -d; echo
kubectl -n jenkins port-forward svc/jenkins 8081:8080      # leave running
```

Open `http://localhost:8081`, log in as `admin`. Add the `vite-google-client-id` credential under Manage Jenkins, Credentials, System, Global credentials. Create the job with the settings above. Click Build Now for the first run. Polling starts after that run, because the first run is when Jenkins reads the trigger from the Jenkinsfile. `zaku-deploy` doesn't exist yet, so the Decide stage builds.

Test for 4a. On the jumphost, with `SHA` set to the commit the build used:

```bash
export DOCKER_CONFIG=$(mktemp -d)
kubectl -n helpudoc get secret harbor-pull -o jsonpath='{.data.\.dockerconfigjson}' | base64 -d > "$DOCKER_CONFIG/config.json"
for n in backend frontend agent inline-sandbox; do
  echo "$n $(~/bin/crane digest --insecure 10.3.100.105:10043/helpudoc/helpudoc-$n:$SHA 2>&1 | tail -1)"
done
rm -rf "$DOCKER_CONFIG"; unset DOCKER_CONFIG
kubectl -n helpudoc get deploy helpudoc-app \
  -o jsonpath='{.spec.template.spec.containers[?(@.name=="agent")].image}{"\n"}'
```

- Red, before the first build: each line ends in `NOT_FOUND`.
- Green, after a build that ends `Finished: SUCCESS`: four `sha256:` digests, and the app's agent image is unchanged (`WRITE_DEPLOY` is off).

#### 4b. Deploys

Run groups C and D in one sitting. Between them, Argo CD watches `zaku-deploy` and Jenkins doesn't write it yet, so pushes to `chore/zaku-cicd` deploy nothing.

A. Jenkins UI: add the `github-helpudoc` credential.

B. Laptop: create `zaku-deploy` with only `infra/zaku/k8s`, exactly as it is on `chore/zaku-cicd` now. Argo CD runs that state today, so the switch in group C changes nothing on the cluster. A separate worktree keeps the untracked files in the main checkout out of the way.

```bash
git fetch origin
git rev-parse --short=8 origin/chore/zaku-cicd      # the source commit, used in the message below
git worktree add --detach /tmp/zaku-deploy origin/chore/zaku-cicd
cd /tmp/zaku-deploy
git switch --orphan zaku-deploy
git checkout origin/chore/zaku-cicd -- infra/zaku/k8s
git commit -qm "deploy: seed from chore/zaku-cicd <short sha from above>"
git push origin zaku-deploy
cd -
git worktree remove /tmp/zaku-deploy

git ls-tree -r --name-only origin/zaku-deploy | cut -d/ -f1-3 | sort -u           # expect: infra/zaku/k8s
git diff --stat origin/chore/zaku-cicd origin/zaku-deploy -- infra/zaku/k8s       # expect: no output
```

C. Jumphost: point Argo CD at `zaku-deploy`. `SHA` is any pushed commit that has the new `application.yaml`.

```bash
SHA=<sha>
kubectl apply -f "https://raw.githubusercontent.com/plc1220/HelpUDoc/$SHA/infra/zaku/cicd/argocd/application.yaml"
```

D. Laptop: set `WRITE_DEPLOY = true` in the Jenkinsfile, commit and push. The live tag `c5108e6f` differs from the new commit in the image inputs, so Jenkins builds, smoke-tests and writes the first real deploy. `helpudoc-app` restarts once, about 3 min down.

Test for 4b, part 1 (group C). On the jumphost, before and after the apply:

```bash
kubectl -n argocd get applications.argoproj.io helpudoc-zaku -o jsonpath=\
'{.spec.source.targetRevision} {.status.sync.status} {.status.health.status} {.status.sync.revision}{"\n"}'
kubectl -n helpudoc get pods -o custom-columns=NAME:.metadata.name,START:.status.startTime
```

- Red, before: `chore/zaku-cicd Synced Healthy <source sha>`.
- Green, about a minute after: `zaku-deploy Synced Healthy <seed sha>`, and every pod keeps its start time.

Test for 4b, part 2 (group D). On the laptop, then the jumphost:

```bash
git rev-parse HEAD                                   # SRC, the WRITE_DEPLOY commit
git fetch origin && git log --oneline -1 origin/zaku-deploy
kubectl -n helpudoc get deploy helpudoc-app \
  -o jsonpath='{.spec.template.spec.containers[?(@.name=="agent")].image}{"\n"}'
```

- Red, right after the push: `origin/zaku-deploy` shows the seed commit, and the image ends `:c5108e6f…`.
- Green, within about 20 min (poll, build, smoke, Argo CD poll): `origin/zaku-deploy` shows `deploy <first 8 of SRC>`, and the image ends `:<SRC>`. `chore/zaku-cicd` has no commit from `zaku-jenkins`.

### 5. Clean up

Once nothing pulls from GCR, remove `zaku-registry-pull` from `00-namespace.yaml` and `49-skill-sandbox.yaml`.

One GCR ref lives outside git: `HELPUDOC_SANDBOX_IMAGE` in the hand-made ConfigMap `helpudoc-config` (see the step 3 BACKLOG entry). Move it to Harbor before removing the secret. Open question for step 4: set it in `50-app.yaml` to the agent image, like `HELPUDOC_INLINE_SANDBOX_IMAGE`, so Jenkins sets its tag with every deploy. GKE's `deploy-gke.yml` does the same by patching the ConfigMap with the new agent image.

After the promotion gate is on `master`, test a build from `master` with `PROMOTE_SHA` blank. Confirm the build leaves `zaku-deploy` unchanged before switching the active Jenkins job to `*/master`. Argo CD continues to watch `zaku-deploy`. See [the promotion flow](zaku_CICD_flow.md).

Test for step 5:

```bash
kubectl -n helpudoc get sa default -o jsonpath='{.imagePullSecrets[*].name}{"\n"}'
```

- Red, before: `zaku-registry-pull harbor-pull`.
- Green, after: `harbor-pull`.

## Files

| File | Change | Step |
|---|---|---|
| `infra/zaku/cicd/argocd/application.yaml` | New, then `targetRevision: zaku-deploy` | 2, 4 |
| `infra/zaku/k8s/50-app.yaml`, `60-frontend.yaml`, `52-daily-reflection-cron.yaml` | Registry prefix. Jenkins sets the tags on `zaku-deploy` only | 3, 4 |
| Branch `zaku-deploy` | New, only `infra/zaku/k8s`, written by Jenkins | 4 |
| `infra/zaku/k8s/49-skill-sandbox.yaml` | Admission prefix, pull secret | 3, 5 |
| `infra/zaku/k8s/00-namespace.yaml` | Pull secret | 3, 5 |
| `infra/zaku/cicd/jenkins/values.yaml` | New | 4 |
| `infra/zaku/cicd/jenkins/buildkitd.toml` | New. The CA isn't in git | 4 |
| `infra/zaku/cicd/Jenkinsfile` | New | 4 |
| `infra/zaku/README.md` | New. Day-to-day operation: chart versions, hand-made secrets, Jenkins job settings, rollback, opening each UI | 4 |
| `docs/zaku_steps.md` | Fix the Registry row and decision, link step 8 to this doc, add open items for the Harbor certificate and the GitHub token | 1 |

## Asks for other people

| Who | Ask | Blocks |
|---|---|---|
| Senior | Approval to move zaku off GCR. Approved 2026-12-02 | Step 3 |
| Senior | A GitHub token with write access to `plc1220/HelpUDoc` for Jenkins. Received 2026-12-03, write access not checked yet | Step 4 |

## BACKLOG

Progress log, updated at the end of every step. Nothing is committed yet.

| Step | Status | Date |
|---|---|---|
| 0. Branch and plan | Done | 2026-12-01 |
| 1. Harbor gate | Done | 2026-12-01 |
| 2. Argo CD | Done | 2026-12-02 |
| 3. Switch to Harbor | Done | 2026-12-02 |
| 4. Jenkins | 4a done. 4b group A done (token in Jenkins). Next 4b group B | 2026-12-03 |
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

### Step 2. Argo CD (done 2026-12-02)

Changes:

- Repo: new `infra/zaku/cicd/argocd/application.yaml`. Application `helpudoc-zaku`, source `infra/zaku/k8s` on `chore/zaku-cicd`, `directory.exclude: 52-daily-reflection-cron.yaml`, no resources finalizer. `syncPolicy.automated: {}`, applied on 2026-12-02 (group E). Committed as `18008010` and pushed. This doc isn't committed yet.
- Laptop: Helm v4.3.2 (`brew install helm`), chart repo `argo` added.
- Cluster: `kubectl apply -f infra/zaku/k8s/50-app.yaml` by hand first. It applied the two committed but never-applied changes (`ZENOVA_API_KEY`, keepalives on `AGENT_STORE_DATABASE_URL`). The app pod restarted once (new pod `helpudoc-app-5c7bf5d76d-t64z6`, started 09:22 UTC), 4/4, backend `/api/health` ok. Then Helm release `argocd`, chart `argo-cd` 10.20.2, Argo CD v3.6.3, namespace `argocd`, default values. Then the Application, and one manual sync from the UI with no options ticked.

Test: `kubectl -n argocd get applications.argoproj.io helpudoc-zaku` sync and health, plus `helpudoc` pod names and start times.

- Red, before the sync: `OutOfSync Healthy`, all 47 objects out of sync.
- Green, after the sync: `Synced Healthy`. Sync operation `Succeeded`, 47 of 47 objects `Synced`, revision `4f3b0175` (tip of `origin/chore/zaku-cicd`). All 10 `helpudoc` pods kept their names and start times. No CronJob was created.
- Green, after group E (2026-12-02, from the jumphost): `.spec.syncPolicy` is `{"automated":{}}`, status `Synced Healthy 1800801092c0cfb56aa18ccdd0485d027ab7632b`. All 10 `helpudoc` pods kept the start times they had on 2026-12-01 (`helpudoc-app-5c7bf5d76d-t64z6` at 09:22:36 UTC).

Changes from the plan:

- The first sync wasn't a no-op on its own. `kubectl diff -f infra/zaku/k8s/` showed the two unapplied `helpudoc-app` changes, so we applied `50-app.yaml` by hand first, which restarted the app once.
- The CronJob is excluded until `zaku_steps.md` step 7.
- No GitHub token. The repo is public.
- Group E ran in a different order: commit and push on the laptop first, then `kubectl apply` on the jumphost from the raw GitHub URL at the commit sha. The laptop can't reach the cluster API any more.
- The commit `18008010` holds only `application.yaml`. This doc and the handoff stay uncommitted until step 3.

Notes:

- Every object showed OutOfSync before the first sync, not just the ones `kubectl diff` flagged. Argo CD's default tracking marks each object with the annotation `argocd.argoproj.io/tracking-id`, and objects created by `kubectl apply` don't have it. The sync added it to object metadata only, so no pod restarted.
- Zaku has two resource types named `Application`: Argo CD's `applications.argoproj.io` and ZStack's `applications.app.k8s.io`. A plain `kubectl get application` finds ZStack's and answers `NotFound`. Always use the full name.
- The first `helm install` ended with `failed: context canceled` because it was interrupted. It had only run the `argocd-redis-secret-init` hook. `helm uninstall` and a second `helm install` fixed it. Let `helm install` finish on its own.
- Zaku pulls from `quay.io` (Argo CD), `ghcr.io` (Dex) and `public.ecr.aws` (Redis) without problems.
- The two NetworkPolicies still differ from git in `kubectl diff`, only in how `egress: []` is written. Argo CD counts them as Synced.
- The UI: `kubectl -n argocd port-forward svc/argocd-server 8080:443`, then `https://localhost:8080`, user `admin`. Password: `kubectl -n argocd get secret argocd-initial-admin-secret -o jsonpath='{.data.password}' | base64 -d`.
- Argo CD already showed revision `18008010` as Synced before automatic sync was on. It re-reads the branch every 3 minutes whether or not automatic sync is on, and reports Synced when nothing it deploys changed. So group E didn't prove that automatic sync deploys anything. Step 3 is the first commit that changes `infra/zaku/k8s`, and it tests that.
- With the port-forward running on the jumphost, open the UI from the laptop through an SSH tunnel: `ssh -L 8080:localhost:8080 cmuser@<jumphost>`.

### Step 3. Switch to Harbor (done 2026-12-02)

Changes so far:

- The senior approved moving zaku off GCR on 2026-12-02. `chore/zaku-cicd` is zaku's deploy branch until it merges to `master`. Then Argo CD and Jenkins switch to `master` (step 5).
- Repo, commit `12356ce3` (docs in `f15e9c09`): `50-app.yaml` (7 refs), `60-frontend.yaml` (1) and `52-daily-reflection-cron.yaml` (1) now use `10.3.100.105:10043/helpudoc/helpudoc-*`. The admission policy in `49-skill-sandbox.yaml` checks the Harbor prefix. `harbor-pull` is added next to `zaku-registry-pull` on ServiceAccounts `default` and `helpudoc-agent` in `helpudoc`, and `helpudoc-sandbox-runner` in `helpudoc-sandbox`. No `gcr.io` string is left in `infra/zaku/k8s`.

Group A (2026-12-02, jumphost): `x86_64`, `crane` 0.22.1 in `~/bin`, Harbor ping `Pong`. `zaku-registry-pull` holds logins for `gcr.io` and `asia-southeast1-docker.pkg.dev`. Red test: count `12`.

Group B (2026-12-02, jumphost): the first `crane copy` run pushed every layer, then failed on each image with `GET .../referrers/<digest>: UNAUTHORIZED: un-recognized request`, and wrote no tags. Each GCR tag points at an OCI index with two entries: the `linux/amd64` image and a BuildKit attestation manifest (`vnd.docker.reference.type: attestation-manifest`) that refers to the image. crane 0.22 calls the OCI referrers API when it pushes the attestation, and Harbor 2.6 doesn't have that API. The second run used `crane copy --platform linux/amd64`, which copies only the image. All four passed, and each Harbor digest equals the GCR `linux/amd64` digest:

| Image | Digest | Used by |
|---|---|---|
| `helpudoc-backend` | `sha256:c940e940…` | `helpudoc-app` containers `backend`, `knowledge-worker`; CronJob `reflection-job` |
| `helpudoc-frontend` | `sha256:fa95b9e3…` | `helpudoc-frontend` container `frontend` |
| `helpudoc-agent` | `sha256:c6f92377…` | `helpudoc-app` container `agent`, init containers `seed-skills`, `seed-plugins`, `seed-agent-config` |
| `helpudoc-inline-sandbox` | `sha256:b0fdb560…` | Sandbox Jobs the agent starts in `helpudoc-sandbox` (`HELPUDOC_INLINE_SANDBOX_IMAGE`) |

After group B: the temporary Docker config folder is deleted. `helpudoc-config` (hand-made, not in git) sets `HELPUDOC_SANDBOX_IMAGE` to `gcr.io/my-rd-coe-demo-gen-ai/helpudoc-agent:tool-schema-hotfix-20261117-051209@sha256:d869f945…`. The agent uses this image for declared skill-script Jobs in `helpudoc`, and falls back to `python:3.12-slim` when it's unset. It isn't one of the four copied images. It keeps working after the switch, because `zaku-registry-pull` stays on the ServiceAccounts until step 5. Step 5 has to move it off GCR first.

Group C (2026-12-02): pushed `f15e9c09` (docs) and `12356ce3` (switch). Argo CD synced it on its own, which is the first deploy through automatic sync. Green test: Application `Synced Healthy 12356ce3aa418fbc7ea5f5ae73574ee4b66b3c4e`, `helpudoc-app` rolled out, GCR count `0` (red was 12). New pods `helpudoc-app-78b45d56c4-5wxh5` (03:22:35 UTC) and `helpudoc-frontend-854bdf4cc-v5z82` (03:22:04 UTC). All 10 pods `Running`. The other 8 pods kept their start times.

### Step 4. Jenkins (in progress, 2026-12-02)

Changes so far:

- Repo, not committed: `infra/zaku/cicd/jenkins/values.yaml`, `infra/zaku/cicd/jenkins/buildkitd.toml` (was `buildkitd-config.yaml` with the CA inside, see group A) and `infra/zaku/cicd/Jenkinsfile` with `BUMP_TAGS = false`.
- Versions picked on 2026-12-02: chart `jenkins/jenkins` 5.14.8 (Jenkins 2.580.3), `moby/buildkit:v0.35.1-rootless`.
- The plan's four `buildctl-daemonless.sh` calls became one BuildKit daemon per build pod with four `buildctl` clients. Each `buildctl-daemonless.sh` starts its own daemon on the same state folder, so four in parallel would conflict.
- The token isn't here yet, so step 4 is split into 4a (build, push, smoke) and 4b (deploy).
- Design change, 2026-12-02: Argo CD will watch a deploy branch `zaku-deploy` that only Jenkins writes, instead of Jenkins committing tag bumps to `chore/zaku-cicd`. Reason: with bump commits, a commit with code and YAML goes live in two halves (YAML with old images first, new images about 15 min later), and `helpudoc-app` restarts twice. Discussion in [zaku_deploy_branch_issue.md](zaku_deploy_branch_issue.md). Changes, not committed:
  - Jenkinsfile: new Decide stage (build only when an image input changed since the live tag, or `FORCE_BUILD`), `BUMP_TAGS` became `WRITE_DEPLOY`, the bump stage became "Write zaku-deploy", and the poll trigger moved into `properties()`.
  - `application.yaml`: `targetRevision: zaku-deploy`, applied in 4b group C.
  - Jenkins job: no Poll SCM setting and no excluded regions in the UI.
  - 4b now has groups A to D: credential, seed `zaku-deploy`, switch Argo CD, turn on `WRITE_DEPLOY`. Two tests: the switch changes no pod, then the first deploy lands as one commit on `zaku-deploy`.
- Found while rewriting: the old Jenkinsfile called `properties([disableConcurrentBuilds()])`, which would have deleted the Poll SCM trigger set in the job UI after the first run.

Group A (2026-12-03, jumphost): `helm` isn't installed, so group C installs it in `~/bin`. StorageClass `edge-lvm` exists (`local.csi.aliyun.com`, `WaitForFirstConsumer`, so the Jenkins PVC stays Pending until the pod is scheduled). Namespace `jenkins` doesn't exist. The first `cat` of the CA ran on the jumphost, which doesn't have the file. It lives only on the zaku node.

Group A, CA (2026-12-03, zaku node): saved on the laptop as `~/.secrets/harbor-ca.crt`. The repo is public, so the CA stays out of git (decided 2026-12-03). `buildkitd-config.yaml` became `buildkitd.toml`, and group C creates the ConfigMap by hand from both files. Neither the CA nor the old file was ever pushed. Its CN is `harbor-ca`, not "Untrusted CA" as the Harbor row said before. It's self-signed and valid from 2026-11-12 to 2126-10-19. Check from the laptop with `openssl s_client -connect 10.3.100.105:10043`. Red, without the CA: `Verify return code: 20 (unable to get local issuer certificate)`. Green, with `-CAfile` set to it: `Verify return code: 0 (ok)`, leaf `*.myharbor.com` issued by `harbor-ca`.

Group B (2026-12-03, laptop): pushed `5ca69ece` (docs), `b47bcced` (Jenkinsfile, `jenkins/values.yaml`, `jenkins/buildkitd.toml`) and `5b0e2738` (docs). `application.yaml` with `targetRevision: zaku-deploy` stays uncommitted until 4b.

Test 4a, red (2026-12-03, jumphost, `SHA=5b0e2738`): all four images answer `NOT_FOUND: artifact helpudoc/helpudoc-<name>:5b0e2738… not found`. The app's agent image is `10.3.100.105:10043/helpudoc/helpudoc-agent:c5108e6f…`.

Group C (2026-12-03, jumphost):

- Helm v4.3.2 in `~/bin`.
- Helm release `jenkins`, chart `jenkins/jenkins` 5.14.8, namespace `jenkins`, values from `5b0e2738`. Status `deployed`, revision 1, installed 03:31 UTC. `rollout status sts/jenkins` finished.

- ConfigMap `buildkitd-config` created from `buildkitd.toml` at `5b0e2738` and `~/harbor-ca.crt` on the jumphost (`openssl` prints `subject=CN=harbor-ca`).
- First try at the secrets was wrong. The command as pasted had lost both `$` signs and the space between them: `--docker-username='robothelpudoc+helpudoc-push'--docker-password="HARBOR_PUSH_SECRET"`. The chat window had read the text between the two `$` as a math formula. Kubernetes accepted it, so both secrets held a wrong username and no real password. The group C commands now copy `harbor-pull` from `helpudoc` and keep one `$` per line, with a check that prints the username and password length.
- The check `kubectl get pods,pvc,configmap/...,secret/...` failed with `arguments in resource/name form may not have more than one slash`. kubectl doesn't mix a type list with type/name pairs. Split into two commands.

- Second try: deleted both. Copied `harbor-pull` from `helpudoc`, and created `harbor-push` with one `$` per line. Check: `10.3.100.105:10043 robot$helpudoc+helpudoc-push 32` and `10.3.100.105:10043 robot$helpudoc+helpudoc-pull 32`.
- End of group C: `jenkins-0` `2/2 Running`, PVC `jenkins` `Bound`, 8Gi on `edge-lvm`. ConfigMap `buildkitd-config` with 2 keys, secrets `harbor-push` and `harbor-pull` of type `kubernetes.io/dockerconfigjson`.

Group D (2026-12-03): Jenkins credential `vite-google-client-id` added. The UI opens on the laptop through one command, `ssh -L 8081:localhost:8081 cmuser@<jumphost> 'kubectl -n jenkins port-forward svc/jenkins 8081:8080'`, because the laptop can't reach the cluster API.

Group D, job and first build (2026-12-03): job `helpudoc-zaku` created. Build 1 at `5b0e2738` failed. The image build itself finished, then the push failed with `failed to fetch oauth token: Post "https://10.3.100.105:10043/service/token": tls: failed to verify certificate: x509: certificate signed by unknown authority`. Before a push, BuildKit gets a login token from Harbor, and the client `buildctl` does that fetch, not the daemon (log line `[auth] helpudoc/helpudoc-frontend:pull,push token for 10.3.100.105:10043`). `buildctl` only trusts the system CAs, so the `ca` setting in `buildkitd.toml` didn't help it. Fix: env `SSL_CERT_DIR=/etc/ssl/certs:/etc/buildkit` on the `buildkit` container in the Jenkinsfile. Go programs then trust the system CAs plus `harbor-ca.crt`. This is the red result for the fix. The GitHub token had nothing to do with it, because 4a never writes to GitHub.

Build 2 at `d78d7209` (2026-12-03): pushed `42c8299b` (the `SSL_CERT_DIR` fix) and `d78d7209` (docs), and the poll started the build. The Harbor login and all four pushes passed, which is the green result for the `SSL_CERT_DIR` fix. Smoke failed. `smoke_import.py` passed, `officecli --version` printed `1.0.163`, and `smoke_officecli.py` stopped with `Pinned OfficeCLI failed version or integrity verification`. The agent expects 1.0.143 with sha256 `6a29c598…` (`OfficeRunnerConfig` and the `OFFICECLI_*` args in `agent/Dockerfile.gke`). The Dockerfile checks that sha256 right after the download, so the binary was 1.0.143 at that moment and changed later. Suspect: OfficeCLI updates itself when it runs without `OFFICECLI_SKIP_UPDATE=1`. The Dockerfile runs `officecli --version` in the install step, before the `ENV OFFICECLI_SKIP_UPDATE=1` line, and the image runs as root. A build with no cache would then ship the newest OfficeCLI. GKE's cached layer would keep 1.0.143. The GitHub token had nothing to do with it.

Check (2026-12-03, jumphost, `sha256sum /usr/local/bin/officecli` in a pod from each image, without running OfficeCLI): live `c5108e6f` gives `6a29c598…` (the pinned 1.0.143), new `d78d7209` gives `ba4d75d2…`. So the build changed the binary. The only commands after the checksum check in that `RUN` step are `chmod` and `officecli --version`, so `officecli --version` updated itself. Kubectl printed `couldn't attach to pod/oc-check, falling back to streaming logs` for the second image. The container had already finished, so this is harmless.

Fix: `agent/Dockerfile.gke` runs `OFFICECLI_SKIP_UPDATE=1 officecli --version` in the install step. The changed command also invalidates the bad cached layer in Harbor. GKE has the same bug, hidden by its layer cache. Its next build without cache would ship the newest OfficeCLI too. The images tagged `d78d7209` stay in Harbor and were never deployed.

Build 3 at `0a3e20c8` (2026-12-03): pushed `32ebec35` (Dockerfile fix) and `0a3e20c8` (docs). Green for the OfficeCLI fix: `officecli --version` prints `1.0.143`, `smoke_officecli.py` prints `"status":"ok"` with docx, xlsx and pptx, `smoke_office_preview.py` prints `"office_preview": "ok"`, the sandbox `docx` import passes, `Finished: SUCCESS`.

Test 4a, green (2026-12-03, jumphost, `SHA=0a3e20c8`):

| Image | Digest |
|---|---|
| `helpudoc-backend` | `sha256:412c46c6…` |
| `helpudoc-frontend` | `sha256:3174a78a…` |
| `helpudoc-agent` | `sha256:67d477bc…` |
| `helpudoc-inline-sandbox` | `sha256:a24054cb…` |

The app's agent image is still `…:c5108e6f…`, so nothing was deployed. 4a is done.

Notes:

- Each `Running on helpudoc-zaku-<build>-…` line in the log is a temporary agent pod in namespace `jenkins`, one per `podTemplate` in the Jenkinsfile: the build pod (`jnlp` and `buildkit`), the smoke pod (`jnlp`, `agent` and `sandbox`) and, from 4b, the write pod (`jnlp`). Jenkins deletes each pod when its block ends. `kubectl -n jenkins get pods -o wide` shows them only while a build runs.

4b group A (2026-12-03): Jenkins credential `github-helpudoc` added, kind "Username with password", the token from the senior.

The 4b group B commands now use a fixed worktree path and one `$` per line, because two `$` on one line got mangled in chat (see group C above).

4b group B (2026-12-03, laptop): seeded `zaku-deploy` with `038921a3` ("deploy: seed from chore/zaku-cicd 0a3e20c8"), only `infra/zaku/k8s`. `git diff --stat` between `origin/chore/zaku-cicd` and `origin/zaku-deploy` on `infra/zaku/k8s` prints nothing. Pushed `bff96d08` with `application.yaml` (`targetRevision: zaku-deploy`) and this doc. The push starts build 4, which writes nothing because `WRITE_DEPLOY` is still `false`.

Test 4b part 1 (2026-12-03, jumphost):

- Red, before group C: `chore/zaku-cicd Synced Healthy bff96d08…`.
- Group C: `kubectl apply` of `application.yaml` from `bff96d08` printed `application.argoproj.io/helpudoc-zaku configured`.
- Green, about a minute later: `zaku-deploy Synced Healthy 038921a3…`. `diff` of the `helpudoc` pod names and start times before and after printed nothing. All 10 pods kept their start times, with `helpudoc-app-78b45d56c4-5wxh5` still at 2026-12-02T03:22:35Z.

Next: 4b group D, set `WRITE_DEPLOY = true` in the Jenkinsfile and push. Then the 4b part 2 test.
