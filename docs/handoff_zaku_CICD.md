# Handoff: Zaku CI/CD

State at the end of the 2026-12-01 session. The plan, the commands and the progress log are in [zaku_CICD.md](zaku_CICD.md). Read its BACKLOG section first.

## Goal

A pipeline that runs entirely inside zaku. Jenkins builds the four app images from git and pushes them to Harbor, then writes the new tag into `infra/zaku/k8s`. Argo CD applies `infra/zaku/k8s` to the cluster. Order: Harbor, Argo CD, switch the app to Harbor, Jenkins, clean up.

## Where things stand

| Step | State |
|---|---|
| 0. Branch and plan | Done |
| 1. Harbor gate | Done |
| 2. Argo CD | Installed and synced once by hand. Group E not run: apply `syncPolicy.automated`, commit, push, check Argo CD follows the new commit |
| 3. Switch the app to Harbor | Not started. Needs the senior's approval to move zaku off GCR |
| 4. Jenkins | Not started. Needs a GitHub token with write access to `plc1220/HelpUDoc` |
| 5. Clean up | Not started |

## Next action

Run group E in step 2 of [zaku_CICD.md](zaku_CICD.md). Expected result: `Synced Healthy <sha>`, where the sha matches `git rev-parse HEAD`. Then mark step 2 done in the BACKLOG.

After that, ask the senior about step 3 (move off GCR) and step 4 (GitHub token) together.

## Git

- Branch `chore/zaku-cicd`, made from `chore/adapt-zaku`. `origin/chore/zaku-cicd` is at `4f3b0175`, which only adds `docs/zaku_CICD.md` on top of `chore/adapt-zaku`.
- Not committed yet:
  - `docs/zaku_CICD.md`: updates since `4f3b0175`, covering the step 1 and 2 results and commands.
  - `infra/zaku/cicd/argocd/application.yaml`: new. The file already has `syncPolicy.automated: {}`. The cluster copy doesn't, until group E.
  - `docs/handoff_zaku_CICD.md`: this file.
  - `docs/zaku_steps.md`: the user's older edits plus three registry edits from this session (Registry fact, Registry decision, step 8), which now point to `zaku_CICD.md`.
  - Ten untracked docs from earlier work (`agent_flow.md`, `zentrix_models_integration.md` and others). The user may stash them. They aren't part of this work.
- Group E commits only `application.yaml` and `zaku_CICD.md`. Add this handoff to that commit if wanted.

## Cluster

Harbor (namespace `harbor`, v2.6.0, `https://10.3.100.105:10043`):

- ZStack set containerd to trust Harbor: `/etc/containerd/certs.d/10.3.100.105:10043/` holds `hosts.toml` and `ca.crt`. The certificate covers IP 10.3.100.105.
- Private project `helpudoc`, created by us. It holds `helpudoc/busybox:1.36`, a test image.
- Robot `robot$helpudoc+helpudoc-push` (Push Repository, Pull Repository) and robot `robot$helpudoc+helpudoc-pull` (Pull Repository). Both never expire. Their secrets are on the user's laptop in `~/.secrets/harbor-helpudoc-push.json` and `~/.secrets/harbor-helpudoc-pull.json`.
- Secret `harbor-pull` in `helpudoc` and `helpudoc-sandbox`. No service account uses it yet. Step 3 adds it.

Argo CD:

- Helm release `argocd`, chart `argo-cd` 10.20.2, Argo CD v3.6.3, namespace `argocd`, default values.
- Application `helpudoc-zaku`: `infra/zaku/k8s` on `chore/zaku-cicd`, CronJob file excluded, no automatic sync on the cluster yet. Last sync at revision `4f3b0175`: 47 of 47 objects Synced, no pod restarted.
- UI: `kubectl -n argocd port-forward svc/argocd-server 8080:443`, then `https://localhost:8080`, user `admin`. A port-forward may still be running in the user's second terminal.

App:

- `helpudoc-app` restarted once on 2026-12-01 at 09:22 UTC (pod `helpudoc-app-5c7bf5d76d-t64z6`). The restart applied the committed `ZENOVA_API_KEY` and `AGENT_STORE_DATABASE_URL` keepalive changes. The app is 4/4 and healthy. Images are still `gcr.io/my-rd-coe-demo-gen-ai/helpudoc-*:c5108e6f…`.
- CronJob `helpudoc-daily-reflection` doesn't exist. It waits for `zaku_steps.md` step 7. Step 2 of `zaku_CICD.md` says how to add it through Argo CD later.

## Working rules

- The user runs every command that changes the cluster, and every git commit and push. Claude writes files, gives one command group per turn with the expected output, and checks the pasted output. Read-only `kubectl` and `kubectl diff` from Claude are fine.
- The user is new to Kubernetes. Explain a term the first time it comes up, in plain words.
- Manifest edits: only what's needed. No probes, extra Services or restated defaults.
- Write docs with the unslop rules: plain words, sentence-case headings, no em dashes, active voice.
- Each step ends with one red/green test, defined at the end of its section in `zaku_CICD.md`. Run it before the step (fails), then after (passes). Keep tests minimal.
- After each step, update the BACKLOG: the status table, plus a subsection with changes, test result, changes from the plan and notes.

## Gotchas

- Use `kubectl get applications.argoproj.io`. ZStack also installed `applications.app.k8s.io`, and a plain `kubectl get application` finds that one and answers `NotFound`.
- On the node, remove an image name with `ctr -n k8s.io images rm <name>`. `crictl rmi` deletes every name on the image. It once removed ZStack's `172.31.12.251:10043/zstackio/inspection-scratch:latest`, which was restored the same day.
- Don't press Ctrl-C during `helm install`. It leaves a `failed` release that needs `helm uninstall` first.
- Before Argo CD's first sync, every object shows OutOfSync because it lacks the `argocd.argoproj.io/tracking-id` annotation. The sync adds the annotation and restarts nothing.
- The laptop doesn't have ZStack's CA, so `crane` from the laptop needs `--insecure`. In step 4, BuildKit uses the CA file from the node instead.
- `crane copy` prints `UNAUTHORIZED ... library/busybox, action: pull` with `retrying without mount`. That's harmless. Harbor refuses crane's layer-reuse shortcut, and crane uploads the layer normally.
- Harbor 2.6 names the robot permissions "Push Repository" and "Pull Repository".
- The repo is public, so Argo CD needs no GitHub token. Jenkins needs one to push tag bumps.
- `master` has no branch protection. Argo CD and Jenkins move to `master` after `chore/zaku-cicd` merges (step 5).

## Open asks

| Who | Ask | Blocks |
|---|---|---|
| Senior | Approval to move zaku off GCR | Step 3 |
| Senior | A GitHub token with write access to `plc1220/HelpUDoc` for Jenkins | Step 4 |
