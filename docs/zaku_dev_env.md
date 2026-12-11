# Zaku dev environment

Working plan for a second HelpUDoc environment on zaku, used to test every change before it reaches prod. Branch `chore/zaku-dev-env`, created from `master` on 2026-12-11. The CI/CD it builds on is in [zaku_CICD.md](zaku_CICD.md) and [zaku_CICD_flow.md](zaku_CICD_flow.md).

## Context

Zaku runs one HelpUDoc environment: namespace `helpudoc`, at `https://lumostudio.cloudmile-coe.com`. Every merge is tested directly on it.

The goal is a dev environment on the same cluster at `https://lumostudio-dev.cloudmile-coe.com`. Every `master` commit runs there first. Prod only gets a commit that passed on dev, and it gets the same images dev ran.

## Decisions

| # | Topic | Decision | Date |
|---|---|---|---|
| 1 | Where | Same zaku cluster, in new namespaces `helpudoc-dev` and `helpudoc-dev-sandbox` | 2026-12-11 |
| 2 | Dev stack | A full copy with its own data: app, frontend, caddy, postgres, redis, rustfs, clickhouse, langfuse, aws-pricing-mcp | 2026-12-11 |
| 3 | Manifests | Kustomize. `infra/zaku/k8s/kustomization.yaml` lists the current files. `infra/zaku/k8s-dev/kustomization.yaml` reuses that folder and patches only what differs | 2026-12-11 |
| 4 | Dev trigger | Every `master` commit that passes the smoke tests goes to dev with no approval | 2026-12-11 |
| 5 | Branch model | Trunk-based. Developers branch from `master` and merge back to it, as today. There is no long-lived `dev` branch. Images are built once, and prod gets the tag dev ran | 2026-12-11 |
| 6 | Dev check | After each dev deploy, Jenkins waits until the dev Deployments run the new tag, then calls `/api/health` and `/` on the dev Caddy inside the cluster. It posts GitHub commit status `zaku-dev-check` on the sha. Promotion requires that status to be green | 2026-12-11 |
| 7 | Hostname | One hostname: `lumostudio-dev.cloudmile-coe.com`. The cloud team adds it to the Google load balancer. The dev Langfuse UI has no public name; open it through the jumphost with `port-forward`, like Jenkins and Argo CD | 2026-12-11 |
| 8 | Secrets | New random values for internal secrets (database, Redis and RustFS passwords, session secrets, Langfuse keys). External keys (Gemini, Zenova, AWS, GCP cost, Google OAuth client) are copied from prod | 2026-12-11 |
| 9 | Size | Same CPU and memory as prod. Smaller disks: RustFS 20Gi, Postgres 10Gi, workspace 10Gi, ClickHouse 10Gi. A ResourceQuota on `helpudoc-dev` caps dev at prod's totals | 2026-12-11 |
| 10 | Daily reflection | In dev with `suspend: true`. It runs only when started by hand | 2026-12-11 |
| 11 | Who can promote | Not part of this plan. See [Open items](#open-items) | 2026-12-11 |
| - | Deploy branch | `zaku-deploy-dev`, written only by Jenkins, the same as `zaku-deploy` | 2026-12-11 |

The hostname `lumostudio.cloudmile-coe-dev.com` was the first choice. `cloudmile-coe-dev.com` isn't registered (`whois` finds no match), so dev uses a name under the existing `cloudmile-coe.com` zone.

The `dev` branch model (feature to `dev`, then `dev` to `master`) was considered and dropped. A merge from `dev` to `master` creates a new sha, so Jenkins would rebuild the images and prod would run a build nobody tested. Hotfixes on `master` would also have to be merged back into `dev`.

## What exists today

Checked on 2026-12-11.

| Piece | State |
|---|---|
| Manifests | `infra/zaku/k8s`, 17 files. Every namespaced object has `namespace: helpudoc` |
| Cluster-wide objects | Namespaces `helpudoc` and `helpudoc-sandbox`, RuntimeClass `gvisor`, and the ValidatingAdmissionPolicy and Binding `helpudoc-inline-sandbox-jobs`. The Binding selects namespaces by label `helpudoc.io/purpose: inline-sandbox`, so a dev sandbox namespace with the same label is covered by the existing policy |
| Prod values that name the environment | `50-app.yaml`: `S3_PUBLIC_ENDPOINT`, `HELPUDOC_SANDBOX_NAMESPACE`, `HELPUDOC_INLINE_SANDBOX_NAMESPACE`, `http://rustfs.helpudoc.svc.cluster.local:9000`. `49-skill-sandbox.yaml`: RoleBinding subjects in `helpudoc` and a NetworkPolicy `namespaceSelector` for `helpudoc`. `71-ingress.yaml`: the hosts |
| Hand-made, not in git | `helpudoc-secrets`, `helpudoc-config` (holds URLs such as `LANGFUSE_NEXTAUTH_URL`), `harbor-pull` |
| Prod HTTPS | Not set up in this repo. `lumostudio.cloudmile-coe.com` resolves to `34.142.215.128`, a Google Cloud load balancer. It ends TLS and forwards to zaku. Responses carry `via: 1.1 Caddy, 1.1 google`. The U5b note in [zaku_steps.md](zaku_steps.md) is out of date |
| Prod size | Pods request 2.8 CPU and 13.8 GiB, with limits of 11.7 CPU and 34 GiB. Volumes take about 180 GiB of `edge-lvm` |
| CI/CD | Jenkins job `helpudoc-zaku` polls `master`, builds four images tagged with the sha and smoke-tests them. It writes `zaku-deploy` only when `PROMOTE_SHA` is set. Argo CD Application `helpudoc-zaku` syncs `zaku-deploy:infra/zaku/k8s` into `helpudoc` |
| Promotion gates | Gate 1: `PROMOTE_SHA` must equal the newest `master` commit. Gate 2 (`check-release.py`): GitHub checks `CI status` and `gitleaks` passed for the sha |
| Daily reflection | Runs in prod since `7738c843`, which removed `directory.exclude` from `application.yaml`. Line 9 of [zaku_steps.md](zaku_steps.md) still says it is excluded |
| Render tools | `kubectl` v1.37.2 on the laptop includes Kustomize v5.8.1 |

## Target flow

```
feature branch -> PR -> master
  -> Jenkins polls master every 5 min: build or reuse images (tag = sha), smoke tests
  -> Jenkins writes zaku-deploy-dev: infra/zaku/k8s and infra/zaku/k8s-dev from that sha, tags filled in
  -> Argo CD helpudoc-zaku-dev syncs infra/zaku/k8s-dev into helpudoc-dev
  -> Jenkins dev check: rollout done, /api/health 200, / 200
       -> GitHub commit status zaku-dev-check, success or failure

release owner: Jenkins "Build with Parameters", PROMOTE_SHA = a sha with a green zaku-dev-check
  -> Gate 1: the sha is on master, and zaku-deploy-dev has a commit for it
  -> Gate 2: CI status, gitleaks and zaku-dev-check passed for the sha
  -> no build. Jenkins writes zaku-deploy with infra/zaku/k8s from the sha and the image tag dev ran
  -> Argo CD helpudoc-zaku syncs prod, as today
```

Dev always runs the newest `master`. Prod runs the newest promoted sha. The release owner can promote any sha that passed on dev, even after newer commits have landed on `master`.

The release owner never uses a terminal on zaku. They open Jenkins through the jumphost tunnel (see [zaku_CICD_flow.md](zaku_CICD_flow.md#where-to-look)) and run the job with `PROMOTE_SHA`. To find a sha, look for the green `zaku-dev-check` on a `master` commit in GitHub, or run `git log origin/zaku-deploy-dev`, where each commit names its source sha.

## Changes

### Manifests

`infra/zaku/k8s/kustomization.yaml`, new:

- `resources:` lists the 17 existing files and nothing else. With no transformers, prod renders the same objects.
- Argo CD detects the file and switches the prod app from directory mode to Kustomize mode. Step 2 checks that this changes no object.

`infra/zaku/k8s-dev/`, new, holds `kustomization.yaml` and the patch files next to it:

- `resources: [../k8s, quota.yaml, jenkins-reader.yaml]`.
- Namespaces: `helpudoc` becomes `helpudoc-dev`, and `helpudoc-sandbox` becomes `helpudoc-dev-sandbox`. The sandbox namespace keeps the `helpudoc.io/purpose` and pod-security labels.
  - Kustomize's `namespace:` field sets the main namespace.
  - Patches move the seven sandbox-namespace objects from `49-skill-sandbox.yaml`: a ServiceAccount, a Role, a RoleBinding, two NetworkPolicies, a ResourceQuota and a LimitRange.
  - The step 3 render test checks the result, because Kustomize's namespace handling has edge cases with Namespace objects and RoleBinding subjects.
- Dev leaves out RuntimeClass `gvisor`, the ValidatingAdmissionPolicy and its Binding (`$patch: delete`). The prod app owns them. Two Argo CD apps that own one object keep overwriting each other.
- RoleBinding subjects and the NetworkPolicy `namespaceSelector` point at `helpudoc-dev`.
- `50-app.yaml` env:
  - `S3_PUBLIC_ENDPOINT`: `https://lumostudio-dev.cloudmile-coe.com`;
  - `HELPUDOC_SANDBOX_NAMESPACE`: `helpudoc-dev`;
  - `HELPUDOC_INLINE_SANDBOX_NAMESPACE`: `helpudoc-dev-sandbox`;
  - the RustFS address: `rustfs.helpudoc-dev.svc.cluster.local`.
- Ingress: the app rule's host becomes `lumostudio-dev.cloudmile-coe.com`. A JSON patch removes the Langfuse rule.
- PVC sizes: `workspace-pvc` 10Gi, `clickhouse-pvc` 10Gi, `rustfs` 20Gi, and the Postgres `volumeClaimTemplates` 10Gi.
- CronJob `helpudoc-daily-reflection`: `suspend: true`.
- `quota.yaml`: a ResourceQuota on `helpudoc-dev` at prod's totals. Requests about 3 CPU and 14Gi, limits 12 CPU and 35Gi, storage 70Gi.
- `jenkins-reader.yaml`: a Role with `get`, `list` and `watch` on `deployments`, and a RoleBinding for the Jenkins agent ServiceAccount. Step 1 confirms the ServiceAccount's name.

`infra/zaku/cicd/argocd/application-dev.yaml`, new: Application `helpudoc-zaku-dev`, source branch `zaku-deploy-dev`, path `infra/zaku/k8s-dev`, destination `helpudoc-dev`, `automated: {}`. It has no finalizer, the same as prod, so deleting the Application leaves the app running.

### Jenkinsfile

Changes to [infra/zaku/cicd/Jenkinsfile](../infra/zaku/cicd/Jenkinsfile):

- The body of the "Write zaku-deploy" stage moves into one function, `writeDeploy(branch, folders, tag)`, used for both deploy branches.
  - The dev branch gets `infra/zaku/k8s` and `infra/zaku/k8s-dev`. The prod branch gets `infra/zaku/k8s`, as today.
  - Tags are replaced only in `infra/zaku/k8s/*.yaml`, as today. The dev overlay reads them from there.
  - The commit message keeps its `Source:` and `Images:` lines, because promotion reads them.
- Poll runs (`PROMOTE_SHA` blank):
  - Decide reads the live tag from `zaku-deploy-dev`, and falls back to `zaku-deploy`. Without this change, every poll would rebuild while prod is behind dev.
  - After Smoke, two new stages run: "Write zaku-deploy-dev", then "Dev check".
  - Dev check runs in a pod that has `kubectl` and `curl`, for example `alpine/k8s`. It waits up to 15 min for every `helpudoc-dev` Deployment to run the new tag and finish `rollout status`. It then calls `http://helpudoc-caddy.helpudoc-dev.svc/api/health` and `/`.
  - Dev check posts `zaku-dev-check` with `success` or `failure` to `POST /repos/plc1220/HelpUDoc/statuses/{sha}`, using the `github-helpudoc` credential. It also runs when the dev branch already matched and Jenkins committed nothing.
- Promotion runs (`PROMOTE_SHA` set):
  - Jenkins checks out the sha itself, not the newest `master`.
  - New Gate 1: `git merge-base --is-ancestor SHA origin/master`, and `zaku-deploy-dev` has a commit whose message names the sha. The `Images:` line of that commit gives the tag.
  - No Build, Smoke or dev write.
  - Gate 2, then `writeDeploy('zaku-deploy', ['infra/zaku/k8s'], tag)`.

[check-release.py](../infra/zaku/cicd/check-release.py) also requires commit status `zaku-dev-check` to be `success` for the sha. GitHub keeps commit statuses apart from check runs, so this check uses the statuses API, separate from the existing loop.

### Docs

- This file, with the BACKLOG below.
- [zaku_CICD_flow.md](zaku_CICD_flow.md):
  - add the dev step to "What happens after you merge";
  - explain how to pick a sha with a green `zaku-dev-check`;
  - add dev rollback and the dev Argo CD app name.
- [zaku_steps.md](zaku_steps.md) line 9: fix the out-of-date sentences on the CronJob and TLS.

### Set up by hand on the cluster

The repo is public, so these stay out of git, as in prod. Claude gives the commands one group at a time, and you run them on the jumphost.

- Namespaces `helpudoc-dev` and `helpudoc-dev-sandbox`. Create them by hand first, so the secrets exist before Argo CD starts any pod. Argo CD adopts them later.
- `harbor-pull` copied from `helpudoc` into both namespaces.
- `helpudoc-secrets` in `helpudoc-dev`: new internal values, external keys copied from prod.
- `helpudoc-config` in `helpudoc-dev`: a copy of prod with dev values. `LANGFUSE_NEXTAUTH_URL` becomes `http://localhost:3001`, the port-forward address. Any other key that holds a prod hostname changes too.
- The dev Langfuse project and its keys, once dev Langfuse runs:
  1. Open Langfuse: `ssh -L 3001:localhost:3001 cmuser@<jumphost> 'kubectl -n helpudoc-dev port-forward svc/langfuse-web 3001:80'`, then `http://localhost:3001`.
  2. Create a project.
  3. Put its `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY` into the dev `helpudoc-secrets`.

  The app treats both keys as optional, so it runs before this.

## Who does what

You run every command that changes the cluster. Claude writes the files, gives one command group per step with the expected output, and checks the pasted output. Cluster commands run on the jumphost. Git commits and pushes happen on the laptop.

## Asks for other people

| Who | Ask | Blocks |
|---|---|---|
| Cloud team (Google load balancer) | Add `lumostudio-dev.cloudmile-coe.com` with the same backend as prod: zaku's ingress, same IP and port, Host header kept. A DNS record and a certificate for it. Zaku's ingress picks the app by hostname, so dev needs no new port | Step 9 |
| Owner of the Google OAuth client | Redirect URI `https://lumostudio-dev.cloudmile-coe.com/api/auth/google/callback` and JavaScript origin `https://lumostudio-dev.cloudmile-coe.com` | Google sign-in on dev |
| Senior (owner of the Jenkins GitHub token) | Renew the `github-helpudoc` token before it expires on 2027-01-02 02:10 UTC, and give it "Commit statuses: Read and write" if step 1 shows it lacks this. After expiry, Jenkins can't write `zaku-deploy` or `zaku-deploy-dev` | Prod promotion from 2027-01-02, and step 7 |
| Repo owner | Branch protection on `master`: PR required, with required checks `CI status` and `gitleaks`. With this plan, every merge reaches dev within minutes | Nothing, but strongly advised |

## Sequence

Each step ends with one test. Run it before the step and see it fail (red), then after the step and see it pass (green). Progress and results go in the [BACKLOG](#backlog).

| # | Step | Changes prod? | Rollback |
|---|---|---|---|
| 0 | Write this plan | No | Delete the file |
| 1 | Read-only checks | No | None needed |
| 2 | Prod `kustomization.yaml` | Argo CD mode only, no object changes | Revert on `master` and promote |
| 3 | Dev overlay | No | Revert |
| 4 | Send the asks | No | None needed |
| 5 | Hand-made dev objects | No | Delete the two namespaces |
| 6 | Seed `zaku-deploy-dev`, apply the dev Application | No | Delete the Application, then the namespaces |
| 7 | Jenkins dev deploy and dev check | No | Revert the Jenkinsfile |
| 8 | New promotion gate | Promotion rules | Revert the Jenkinsfile and `check-release.py` |
| 9 | Public URL | No | None needed |
| 10 | Docs | No | Revert |

### 0. Write this plan

This file, on `chore/zaku-dev-env`. Nothing else changes until it is reviewed.

### 1. Read-only checks

On the jumphost:

- free CPU and memory on the node (`kubectl describe node`, section "Allocated resources");
- free `edge-lvm` space;
- the live `helpudoc-zaku` spec, which must have no `directory` block (Kustomize mode ignores it);
- the ServiceAccount of the Jenkins agent pods;
- whether the `github-helpudoc` token may post commit statuses.

Test: go when the node fits dev's requests (2.8 CPU and 13.8 GiB) and 70 GiB more disk. Stop when it doesn't, and shrink dev before going on.

### 2. Prod `kustomization.yaml`

Add the file. On the laptop, this script compares the objects in the plain files with the output of `kubectl kustomize infra/zaku/k8s`, matched by kind, namespace and name. Run it from the repo root:

```bash
python3 - <<'EOF'
import glob, subprocess, yaml
def key(d): return (d["apiVersion"], d["kind"], d["metadata"].get("namespace", ""), d["metadata"]["name"])
def objs(text): return {key(d): d for d in yaml.safe_load_all(text) if d}
plain = {}
for f in sorted(glob.glob("infra/zaku/k8s/[0-9]*.yaml")):
    plain.update(objs(open(f).read()))
rendered = objs(subprocess.run(["kubectl", "kustomize", "infra/zaku/k8s"], capture_output=True, text=True, check=True).stdout)
diff = [k for k in plain if plain[k] != rendered.get(k)] + sorted(set(rendered) - set(plain))
print(len(plain), len(rendered), "SAME" if not diff else ("DIFFERENT", diff))
EOF
```

- Red: the file is missing, and `kubectl kustomize` fails.
- Green: `49 49 SAME`.

Merge, then promote this commit with no other change in it.

- Cluster test: the Argo CD source type shows `Kustomize`, the app is `Synced Healthy`, and every `helpudoc` pod keeps its start time.

### 3. Dev overlay

Add `infra/zaku/k8s-dev`. Local render test with `kubectl kustomize infra/zaku/k8s-dev`.

- Red: the folder doesn't exist.
- Green:
  - no object in `helpudoc` or `helpudoc-sandbox`;
  - no cluster-wide object except the two dev Namespaces;
  - no `lumostudio.cloudmile-coe.com` string;
  - the Ingress has one rule, for `lumostudio-dev.cloudmile-coe.com`.

Then a server dry-run from the jumphost, which reads the overlay straight from GitHub:

```bash
SHA=REPLACE_ME
kubectl apply --dry-run=server -k "github.com/plc1220/HelpUDoc//infra/zaku/k8s-dev?ref=$SHA"
```

### 4. Send the asks

The three asks in [Asks for other people](#asks-for-other-people). They run while steps 5 to 8 go on.

### 5. Hand-made dev objects

See [Set up by hand on the cluster](#set-up-by-hand-on-the-cluster).

- Test: the key names in `helpudoc-secrets` and `helpudoc-config` are the same in `helpudoc` and `helpudoc-dev`. Compare names only, never print values.

### 6. Seed `zaku-deploy-dev` and apply the dev Application

Seed `zaku-deploy-dev` the same way as `zaku-deploy` in [zaku_CICD.md](zaku_CICD.md) step 4b group B, with the image tag prod runs now. Then apply `application-dev.yaml`.

- Red: the Application `helpudoc-zaku-dev` doesn't exist.
- Green:
  - `helpudoc-zaku-dev Synced Healthy`;
  - every `helpudoc-dev` pod is `Running`;
  - `curl -H 'Host: lumostudio-dev.cloudmile-coe.com' http://10.3.100.105/api/health` from the jumphost returns 200;
  - every prod pod keeps its start time.

### 7. Jenkins dev deploy and dev check

Push the Jenkinsfile change, then a docs-only commit.

- Red, before the change: `zaku-deploy-dev` stays at the seed commit after a push to `master`.
- Green:
  - `zaku-deploy-dev` gets `deploy <first 8 of sha>`;
  - GitHub shows `zaku-dev-check` success on that sha;
  - `zaku-deploy` is unchanged.

### 8. New promotion gate

- Red: `PROMOTE_SHA` set to a `master` sha that dev never ran fails at Gate 1.
- Green: promote a sha dev ran while `master` already has a newer commit. Jenkins writes `zaku-deploy` with that sha's tag, and the run has no Build stage.

### 9. Public URL

After the cloud team is done:

- from the laptop, `https://lumostudio-dev.cloudmile-coe.com/api/health` returns 200 with a valid certificate;
- Google sign-in works on dev;
- create the dev Langfuse project and keys.

### 10. Docs

Update [zaku_CICD_flow.md](zaku_CICD_flow.md) and [zaku_steps.md](zaku_steps.md), as listed in [Docs](#docs).

## Rollback

- Dev: delete the Application `helpudoc-zaku-dev`. It has no finalizer, so the dev objects stay. Then `kubectl delete ns helpudoc-dev helpudoc-dev-sandbox`. Prod isn't touched.
- Jenkins: revert the Jenkinsfile commit. Promotion goes back to today's gate.
- Prod `kustomization.yaml`: revert it on `master` and promote. Argo CD goes back to directory mode.

## End-to-end check

Run once every step is done.

1. Merge a small visible change, such as some frontend text, to `master`. Within about 20 min it shows on `https://lumostudio-dev.cloudmile-coe.com`, the commit has a green `zaku-dev-check` on GitHub, and prod is unchanged.
2. Merge a second change, then promote the first sha. Prod shows the first change and not the second. The agent image tag of `helpudoc-app` in prod equals the tag in the `zaku-deploy-dev` commit for the first sha.
3. Promote a sha with no successful `zaku-dev-check`, such as a `master` commit from before this work. Jenkins refuses it at Gate 1 or Gate 2, and `zaku-deploy` is unchanged.

## Files

| File | Change | Step |
|---|---|---|
| `docs/zaku_dev_env.md` | New, this plan | 0 |
| `infra/zaku/k8s/kustomization.yaml` | New, lists the existing files | 2 |
| `infra/zaku/k8s-dev/kustomization.yaml` and patch files | New | 3 |
| `infra/zaku/k8s-dev/quota.yaml`, `jenkins-reader.yaml` | New | 3 |
| `infra/zaku/cicd/argocd/application-dev.yaml` | New | 6 |
| Branch `zaku-deploy-dev` | New, written by Jenkins | 6, 7 |
| `infra/zaku/cicd/Jenkinsfile` | Dev deploy, dev check, new Gate 1 | 7, 8 |
| `infra/zaku/cicd/check-release.py` | Requires `zaku-dev-check` | 8 |
| `docs/zaku_CICD_flow.md`, `docs/zaku_steps.md` | Dev flow, out-of-date lines | 10 |

## Open items

- Who can promote. As far as the repo shows, [values.yaml](../infra/zaku/cicd/jenkins/values.yaml) sets no Jenkins authorization, so anyone who can log in to Jenkins can run `PROMOTE_SHA`. Lock it down when more people get Jenkins logins.
- Per-PR preview environments and Kargo were considered for later. Per-PR previews need more nodes. Kargo is worth a look if a third environment, such as staging, is added.

## BACKLOG

Progress log, updated at the end of every step.

| Step | Status | Date |
|---|---|---|
| 0. Write this plan | Done | 2026-12-11 |
| 1. Read-only checks | Done. Go, but step 7 waits for the token permission | 2026-12-11 |
| 2. Prod `kustomization.yaml` | Local test green. Next: commit, merge, promote alone | 2026-12-11 |
| 3. Dev overlay | To do | |
| 4. Send the asks | To do | |
| 5. Hand-made dev objects | To do | |
| 6. Seed `zaku-deploy-dev`, dev Application | To do | |
| 7. Jenkins dev deploy and dev check | To do | |
| 8. New promotion gate | To do | |
| 9. Public URL | To do | |
| 10. Docs | To do | |

### Step 0. Write this plan (done 2026-12-11)

- Decisions 1 to 11 agreed in a Q&A on 2026-12-11.
- The dev hostname changed from `lumostudio.cloudmile-coe-dev.com` to `lumostudio-dev.cloudmile-coe.com`, because the first domain isn't registered.
- The dev Langfuse hostname was dropped. Dev has one public name.
- Found while planning: prod HTTPS comes from a Google Cloud load balancer, not from the repo, and line 9 of `zaku_steps.md` is out of date.
- Not committed yet.

### Step 1. Read-only checks (done 2026-12-11)

Group A (jumphost):

| Check | Result | With dev | Verdict |
|---|---|---|---|
| CPU requests | 10.5 of 62.9 CPU (16%) | 13.3 (21%) | Fits |
| Memory requests | 25.3 of 501 GiB (5%) | 39.1 GiB (8%) | Fits |
| Memory in use (`kubectl top node`) | 214 GiB (42%) | Dev's limit is 34 GiB | Fits |
| CPU limits | 80.6 CPU (128%, already overcommitted) | 92.3 (147%) | Acceptable. Limits are ceilings, not reservations, and CPU use is 6.6 cores (10%) |
| Memory limits | 136 GiB (27%) | 170 GiB (34%) | Fits |
| `edge-lvm` volume group `zecsi` | 3.39 TiB available of 10.48 TiB | +70 GiB | Fits |

- Prod Application `helpudoc-zaku`: source `{"path":"infra/zaku/k8s","repoURL":"https://github.com/plc1220/HelpUDoc.git","targetRevision":"zaku-deploy"}`, `sourceType` `Directory`. It has no `directory` block, so step 2's switch to Kustomize drops no setting.
- Jenkins build pods use ServiceAccount `default` in `jenkins` (the chart's Kubernetes cloud config sets `serviceAccount: "default"`). `jenkins-reader.yaml` binds `system:serviceaccount:jenkins:default`. Any pod in `jenkins` can then read Deployments in `helpudoc-dev`. Only Jenkins and its build pods run there, and the access is read-only, so a dedicated ServiceAccount isn't needed.
- Other users of `edge-lvm`, for reference: `zentrix` (176 GiB), `monitoring` (70 GiB), `zstack-storage` (100 GiB), `gpuworks` (50 GiB).

Group B (run on the jumphost, GitHub token can post commit statuses):

- `GET /repos/plc1220/HelpUDoc` with the token: `HTTP/2 200`, `github-authentication-token-expiration: 2027-01-02 02:10:22 UTC`.
- No `x-oauth-scopes` header, so it's a fine-grained token. The `permissions` block (`admin: true`) shows the owner's role on the repo, not the token's permissions, so it doesn't answer the question.
- The token expires in 22 days. After that, Jenkins can't write `zaku-deploy`, which stops prod promotion. Added to [Asks for other people](#asks-for-other-people).
- A status write to the all-zero sha (`POST /statuses/0000…`, which creates nothing) returned `403 Resource not accessible by personal access token`. The token can't write commit statuses.
- Result: go for steps 2 to 6. Step 7 waits until the senior adds "Commit statuses: Read and write" to the token, which can be done with the renewal. Fallback if that isn't possible: Jenkins records the dev check result as a commit on `zaku-deploy-dev`, which its Contents write permission allows, and Gate 1 reads it from there. That loses the green tick on GitHub but keeps the gate.

### Step 2. Prod `kustomization.yaml` (in progress, 2026-12-11)

Changes, not committed:

- New `infra/zaku/k8s/kustomization.yaml`, listing the 17 files. The plan said 18; that count included the `total` line of `wc`.
- `49-skill-sandbox.yaml`: one rule of the admission policy changed from a `>-` block to a `|-` block. The first two lines of the rule are now one line, and the text is the same.
  - Reason: Kustomize reads and rewrites the YAML. For a `>-` block with indented lines, its rewrite added a blank line after `all(container,`. The rule language ignores whitespace, but Argo CD would still see a changed policy and update the live object. A `|-` block keeps the text exactly as written.
  - A check against `HEAD` confirms the edit changes no object.
- `docs/zaku_CICD_flow.md`: a new manifest file must now be added to `kustomization.yaml`, or nothing deploys it.

Local test:

- Red: `kubectl kustomize infra/zaku/k8s` failed with `unable to find one of 'kustomization.yaml'…`.
- First green run: 49 objects on both sides, but the admission policy `helpudoc-inline-sandbox-jobs` differed by the blank line above.
- After the `|-` change: `49 49 SAME`.

Next: commit and merge, then promote this commit with no other change in it, and run the cluster test.
