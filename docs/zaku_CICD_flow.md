# How a merge to master reaches zaku

For HelpUDoc developers who merge to `master`. Zaku is the single-node Kubernetes cluster from ZStack on our own network. GKE is unchanged and still deploys only through the manual `deploy-gke.yml` workflow.

The build history, the setup commands and the reasons behind each choice are in [zaku_CICD.md](zaku_CICD.md).

## What happens after you merge

Every merge to `master` goes live on zaku. Nobody approves the deploy.

```
merge to master
  -> Jenkins on zaku polls GitHub every 5 min and takes the newest commit
  -> did backend, frontend, agent, packages, skills, plugins or .dockerignore
     change since the images that run now?
       yes: build the four images, push them to Harbor with tag <commit sha>,
            run the smoke tests (about 10 to 15 min)
       no:  keep the images that run now
  -> Jenkins copies infra/zaku/k8s from that commit, sets the image tags,
     and commits it to branch zaku-deploy
  -> Argo CD polls zaku-deploy every 3 min and applies it to the cluster
  -> helpudoc-app restarts, down for about 3 min
```

A code change takes about 20 minutes from merge to running. A YAML-only change takes about 9. A docs-only merge runs Jenkins for about a minute and deploys nothing.

If the build or the smoke tests fail, nothing from that commit goes live, its YAML included. The next merge tries again with everything up to that point.

Jenkins runs one build at a time. Merges that land during a build go out together in the next run.

## What makes Jenkins build new images

Jenkins compares these paths between the running images and the new commit: `backend`, `frontend`, `agent`, `packages`, `skills`, `plugins`, `.dockerignore`. They are the `IMAGE_INPUTS` line in [infra/zaku/cicd/Jenkinsfile](../infra/zaku/cicd/Jenkinsfile), and they match every `COPY` in the four Dockerfiles.

- If you make a Dockerfile copy from a new top-level folder, add that folder to `IMAGE_INPUTS`. Otherwise Jenkins keeps deploying the old images and reports no error.
- A change to the Jenkinsfile alone doesn't rebuild. Run the job with `FORCE_BUILD` ticked.
- The Dockerfiles are shared with GKE. A change to `agent/Dockerfile.gke` changes both.

All four images always share one tag, the source commit sha.

## Changing zaku's Kubernetes config

Edit `infra/zaku/k8s` on `master` like any other code. Don't commit to `zaku-deploy`. Only Jenkins writes it, and its next deploy replaces the whole folder.

The image tags in `infra/zaku/k8s` on `master` are old on purpose. Jenkins sets the real tags on `zaku-deploy`. Don't update them by hand. If a merge conflicts on a tag, either side is fine.

Some objects aren't in git and are created by hand on the cluster: Secret `helpudoc-secrets`, ConfigMap `helpudoc-config`, and the Harbor pull Secret `harbor-pull`. If your change reads a new key from `helpudoc-secrets` or `helpudoc-config`, ask whoever runs zaku to add the key before you merge. A missing key that isn't marked `optional: true` stops the pod from starting.

## What Argo CD doesn't do

Argo CD applies what's in git and nothing more. Prune and self-heal are off.

- Deleting a YAML file doesn't delete the object on the cluster. Someone has to delete it with `kubectl`.
- A change made with `kubectl edit` stays until a later commit changes that object.
- A Job can't change its pod template. If you edit one, such as `43-rustfs-setup.yaml`, the sync fails until someone deletes the Job and syncs again. The steps are in [zaku_CICD.md](zaku_CICD.md), step 5.

## Rolling back

- Fastest: `git revert` the latest commit on `zaku-deploy` and push. Argo CD applies it within 3 minutes. Then fix or revert the change on `master` too, or the next deploy brings it back.
- Normal: revert the commit on `master`. It goes out like any other merge.

Every image Jenkins has built stays in Harbor, so an older tag still pulls.

## Where to look

- Deploy history: `git fetch origin && git log --oneline origin/zaku-deploy`. Each commit is named `deploy <short sha>` and names its source commit.
- Jenkins and Argo CD have no public address. Open them through the jumphost:
  - Jenkins: `ssh -L 8081:localhost:8081 cmuser@<jumphost> 'kubectl -n jenkins port-forward svc/jenkins 8081:8080'`, then `http://localhost:8081`. Job `helpudoc-zaku`.
  - Argo CD: `ssh -L 8080:localhost:8080 cmuser@<jumphost> 'kubectl -n argocd port-forward svc/argocd-server 8080:443'`, then `https://localhost:8080`. Application `helpudoc-zaku`.
- With `kubectl`, use `kubectl get applications.argoproj.io`. Zaku also has ZStack's `applications.app.k8s.io`, and plain `kubectl get application` finds that one.

## Set up by hand, not in git

The repo is public, so these stay on the cluster:

- Harbor project `helpudoc` with robot accounts `helpudoc-push` and `helpudoc-pull`.
- Secrets `harbor-pull` (namespaces `helpudoc`, `helpudoc-sandbox`, `jenkins`) and `harbor-push` (`jenkins`).
- ConfigMap `buildkitd-config` in `jenkins`, with Harbor's CA certificate.
- Jenkins credentials `vite-google-client-id` and `github-helpudoc`. The second is a GitHub token that can push to the whole repo. Jenkins uses it only for `zaku-deploy`.

## Known limits

- The Qwen 4 and Qwen Image 2.1 personas appear in the model dropdown everywhere, but the Zenova gateway is only reachable from zaku. On GKE and in local dev, picking them fails.
- The smoke tests check the agent and sandbox images only. A broken backend or frontend image still deploys.
- Builds have no time limit.
- Harbor keeps every image. Each build adds four images and build cache.
