# CI/CD: Jenkins (local, in Docker)

**Product:** DevGuide AI
**Document version:** 1.0
**Related:** 06-Deployment-AWS.md, `.github/workflows/ci.yml`

---

## 1. Overview

Jenkins runs on this machine in Docker and builds the `main` branch only, and only when you click **Build Now**. Each build gets the same checks as GitHub Actions (format, lint, typecheck, build, unit tests); then Jenkins asks for approval, pushes new Supabase migrations and deploys to the EC2 server from 06-Deployment-AWS.md. Other branches are checked by GitHub Actions on their PRs.

| Part | What is used |
|---|---|
| Image | `jenkins/jenkins:2.580.3-lts-jdk21` + Node 22 (from `node:22-bookworm-slim`), built from `jenkins/Dockerfile` |
| Plugins | `jenkins/plugins.txt` (Pipeline, Multibranch, Git, GitHub Branch Source, SSH Agent, Stage/Graph view, Timestamper) |
| Pipeline | `Jenkinsfile` at the repo root |
| Data | Docker volume `jenkins_jenkins_home` (jobs, builds, npm cache, the server's SSH host key) |
| UI | `http://localhost:8080`, bound to `127.0.0.1` only |
| Branch source | The GitHub repo, read over plain git (no GitHub API, no token), filtered to `main` |
| Deploy script | On the server only: `~/deploy/deploy.sh` (section 7). Not in the repo |
| Deployed code | On the server: `~/devguide-ai`, always the last deployed `main` commit |

### Flow

```
PR merged into main on GitHub ──► you click Build Now on the main job in Jenkins
                                    ▼          (it fetches the latest main from GitHub)
             checkout → npm ci → format → lint → typegen + typecheck → build → test
                                    ▼
             approve → supabase db push → ssh: ~/deploy/deploy.sh <sha> → smoke test
```

Nothing builds on its own: there is no timed scan, and a scan (**Scan Multibranch Pipeline Now**) only lists branches, it never starts a build.

---

## 2. Start and stop

```powershell
docker compose -f jenkins/docker-compose.yml up -d --build
```

```powershell
docker compose -f jenkins/docker-compose.yml stop
```

`down -v` also deletes the `jenkins_home` volume, which means every job, build and setting.

---

## 3. First-time setup

1. Print the one-time unlock password:
   ```powershell
   docker exec devguide-jenkins cat /var/jenkins_home/secrets/initialAdminPassword
   ```
2. Open `http://localhost:8080` and paste it.
3. **Customize Jenkins → Select plugins to install → None → Install.** The plugins from `plugins.txt` are already installed.
4. Create the admin user. Keep the Jenkins URL as `http://localhost:8080/`.

---

## 4. The pipeline job

**New Item → name → Multibranch Pipeline → OK**, then:

- **Branch Sources → Add source → Git** (plain Git, not "GitHub"):
  - Project Repository: `https://github.com/AdityaDey4/devguide-ai.git`
  - Credentials: none (public repo)
  - **Behaviours → Add → Filter by name (with wildcards):** Include `main`, Exclude empty. Only `main` gets a job, so only `main` can be built and deployed.
  - **Property strategy → All branches get the same properties → Add property → Suppress automatic SCM triggering.** A scan then never starts a build.
- **Build Configuration:** by Jenkinsfile, script path `Jenkinsfile`.
- **Scan Multibranch Pipeline Triggers:** leave **Periodically if not otherwise run** unticked.
- **Orphaned Item Strategy:** keep **Discard old items**, so jobs of branches outside the filter are removed.
- **Save.** Jenkins scans once and creates the `main` job, without building it.

**To build:** open the job → `main` → **Build Now**. The build fetches the latest `main` from GitHub.

**Why plain Git and not the "GitHub" source:** plain Git reads the repo with `git`, with no GitHub API rate limit and no token.

`main` is guarded in three places: the job's branch filter, `when { branch 'main' }` on every deploy stage of the `Jenkinsfile`, and `deploy.sh` on the server, which refuses any commit that is not on `origin/main`.

---

## 5. The checks

| Stage | Command |
|---|---|
| Install | `npm ci` |
| Format | `npm run format:check` |
| Lint | `npm run lint` |
| Typecheck | `npx next typegen && npm run typecheck` |
| Build | `npm run build` |
| Test | `npm test` (offline unit tests) |

Placeholder Supabase values are set in the `Jenkinsfile`, as in `ci.yml`; the checks never use real secrets. Starting a new build aborts a running one, including one waiting for deploy approval. Builds time out after 60 minutes.

---

## 6. Deploy

```
Checks pass
   ▼
Approve deploy   Jenkins pauses: click "Deploy" within 15 minutes, or the build is aborted
   ▼
Migrate          npx supabase db push --remote=<ref>: only migrations the cloud project lacks
   ▼
Deploy           ssh ubuntu@server "bash ~/deploy/deploy.sh <sha>"
                   refuse if <sha> is not on origin/main, or another deploy is running
                   pm2 stop devguide                         ← app is down from here
                   ~/devguide-ai: git checkout <sha> (as branch main), npm ci, npm run build
                   pm2 start devguide, health check http://127.0.0.1:3000/login, up to 60 s
                     ok   → done                             ← app is up again
                     fail → check out, build and start the previous commit again, build fails
   ▼
Smoke test       curl https://devguide.adityadey.xyz/login (DNS, nginx, HTTPS)
```

- **Downtime:** the app is stopped while it installs and builds in its own folder, a few minutes on the t3.small. Stopping it also frees memory for the build. Guides being generated are stopped; that is why the approval step is there.
- **Exact commit:** the server checks out the commit that passed CI, not whatever `main` points to at that moment.
- **Untracked files survive:** `git checkout` keeps `.env.production` and other git-ignored files in `~/devguide-ai`.
- **Migrations** run before the new code goes live. Keep them backward compatible (add columns and tables; drop things in a later release), because if the deploy fails the old code runs against the new schema.
- **Disk:** one copy of the code, `node_modules` and `.next`. Nothing piles up between deploys.

To deploy: merge the PR into `main` on GitHub, then in Jenkins open `main` → **Build Now**. When the checks pass, the build shows **Paused for Input**: click **Deploy**.

---

## 7. Server setup

The deploy script lives on the server, next to the app, not in the repo:

```
/home/ubuntu/
├── deploy/
│   └── deploy.sh        ← run by Jenkins over SSH (copy in the appendix)
└── devguide-ai/         ← git clone of the repo, the deployed code
    └── .env.production  ← real env (chmod 600, git-ignored)
```

On the server:

1. **The app folder.** If `~/devguide-ai` is still there (from 06-Deployment-AWS.md, section 5), keep it. If it was removed, clone it again:
   ```bash
   git clone https://github.com/AdityaDey4/devguide-ai.git ~/devguide-ai
   ```
2. **The env file.** It must be at `~/devguide-ai/.env.production`. If you moved it to `~/devguide/shared/` for the earlier releases layout, copy it back:
   ```bash
   cp ~/devguide/shared/.env.production ~/devguide-ai/.env.production
   chmod 600 ~/devguide-ai/.env.production
   ```
3. **The deploy script.** Create `~/deploy/deploy.sh` with the contents from the appendix:
   ```bash
   mkdir -p ~/deploy
   nano ~/deploy/deploy.sh      # paste, Ctrl+O, Enter, Ctrl+X
   chmod 700 ~/deploy/deploy.sh
   ```
   Or copy it from your PC with `scp -i .\devguide-key.pem deploy.sh ubuntu@devguide.adityadey.xyz:~/deploy/deploy.sh`.
4. **Deploy once from Jenkins.** The script restarts pm2 from `~/devguide-ai` and runs `pm2 save`, so it comes back after a reboot.
5. **Clean up** the earlier releases layout, once the site works:
   ```bash
   rm -rf ~/devguide
   ```

Day to day:

| Task | Command (on the server) |
|---|---|
| Change env values | Edit `~/devguide-ai/.env.production`, then `pm2 restart devguide` (a `NEXT_PUBLIC_*` change needs a new deploy, since it is built in) |
| Load the knowledge base | `cd ~/devguide-ai && npx tsx --env-file=.env.production scripts/ingest.ts` |
| See what is deployed | `git -C ~/devguide-ai log --oneline -1` |
| Logs | `pm2 logs devguide` |
| Change the deploy steps | Edit `~/deploy/deploy.sh` on the server, and update the appendix copy here |

The security group's SSH rule (port 22, My IP) must allow this machine's IP, because Jenkins connects from here.

---

## 8. Jenkins credentials

**Manage Jenkins → Credentials → System → Global credentials → Add Credentials.** The IDs must match exactly.

| ID | Kind | Value |
|---|---|---|
| `ec2-ssh-key` | SSH Username with private key | Username `ubuntu`; private key: the contents of `devguide-key.pem` |
| `supabase-access-token` | Secret text | supabase.com → Account → Access Tokens |
| `supabase-db-password` | Secret text | The cloud project's database password |
| `supabase-project-ref` | Secret text | The project ref (from the project URL) |

**Server host key.** There is no credential for it. On the first deploy, SSH saves the server's host key in `/var/jenkins_home/.ssh/known_hosts` (inside the `jenkins_home` volume) and every later deploy checks it, so a server that answers with a different key is refused. The key stays the same when the instance is stopped and started; only the IP changes.

If the server is ever rebuilt (new instance, new key), the next deploy fails with `Host key verification failed`. Clear the old key once, and the following deploy saves the new one:

```powershell
docker exec devguide-jenkins ssh-keygen -R devguide.adityadey.xyz
```

---

## 9. Rollback

Deploy an older `main` commit. It is rebuilt, so it takes as long as a normal deploy.

- From Jenkins: open an older `main` build → **Replay** → Run, and approve.
- On the server:
  ```bash
  git -C ~/devguide-ai log --oneline -10 origin/main
  bash ~/deploy/deploy.sh <older-sha>
  ```

Migrations are not rolled back; undo a schema change with a new migration.

---

## 10. Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `Cannot connect to the Docker daemon` | Docker Desktop is not running |
| Port 8080 already in use | Change the left side of `127.0.0.1:8080:8080` in `jenkins/docker-compose.yml` |
| No `main` job to click | `Jenkinsfile` missing on `main`, or no scan since the job was created: click **Scan Multibranch Pipeline Now** (it does not build) |
| Build ends with `Killed` | Docker Desktop memory too low for `next build`; raise it in Docker Desktop → Settings → Resources |
| `Could not find credentials entry with ID ...` | Credential missing or ID misspelt (section 8) |
| Deploy: `Host key verification failed` | The server's host key changed since the first deploy (server rebuilt, or not your server). If you rebuilt it, clear the old key (section 8) |
| Deploy: `Connection timed out` on port 22 | Your IP changed: update the SSH rule in the security group, or the A record points to an old IP |
| Deploy: `bash: /home/ubuntu/deploy/deploy.sh: No such file` | Server setup step 3 not done (section 7) |
| Deploy: `.env.production is missing` | Server setup step 2 not done (section 7) |
| Deploy: `is not on main: only main can be deployed` | The commit is not on `origin/main` (e.g. a Replay of another branch's build) |
| Deploy: `another deploy is running` | A deploy (from Jenkins or by hand) is still running on the server; wait for it |
| Deploy: `health check failed` | The new commit did not answer below HTTP 500; the previous one is running again. The pm2 log lines printed in the build log show why |
| Migrate: `password authentication failed` | Wrong `supabase-db-password` |

**Logs**

```powershell
docker logs devguide-jenkins --tail 50
```

---

## Appendix: `~/deploy/deploy.sh`

Reference copy of the script on the server. The server's copy is the one that runs.

```bash
#!/usr/bin/env bash
# DevGuide AI deploy script. Lives on the EC2 server at ~/deploy/deploy.sh
# (not in the repo). Jenkins runs it over SSH after you approve a deploy:
#
#   bash ~/deploy/deploy.sh <commit-sha>
#
# ~/devguide-ai always holds the deployed code. Only commits on origin/main
# can be deployed. If the new commit fails to build or start, the previous
# commit is built and started again.
set -euo pipefail

SHA="${1:?usage: deploy.sh <commit-sha>}"
APP_DIR="${APP_DIR:-$HOME/devguide-ai}"
BRANCH=main
APP=devguide
PORT=3000

log() { echo ">>> $*"; }
fail() { echo "!!! $*" >&2; exit 1; }

# One deploy at a time.
exec 9>"$(dirname "$0")/.deploy.lock"
flock -n 9 || fail "another deploy is running"

# Non-interactive SSH does not read ~/.bashrc, so load nvm by hand.
export NVM_DIR="$HOME/.nvm"
if [ -s "$NVM_DIR/nvm.sh" ]; then
  # shellcheck disable=SC1091
  . "$NVM_DIR/nvm.sh"
  nvm use 22 >/dev/null
fi

cd "$APP_DIR" || fail "$APP_DIR does not exist"
[ -f .env.production ] || fail "$APP_DIR/.env.production is missing"

log "fetching $BRANCH"
git fetch --quiet origin "$BRANCH"
git cat-file -e "$SHA^{commit}" 2>/dev/null || fail "commit $SHA not found on GitHub"
git merge-base --is-ancestor "$SHA" "origin/$BRANCH" \
  || fail "$SHA is not on $BRANCH: only $BRANCH can be deployed"

PREV="$(git rev-parse HEAD)"
log "deployed now: ${PREV:0:12}, deploying: ${SHA:0:12}"

# Checks out a commit, installs, builds and starts it. Uses && so a failure
# returns non-zero (set -e does not apply inside an if condition).
build_and_start() {
  log "checkout ${1:0:12}" &&
    git checkout --quiet --force -B "$BRANCH" "$1" &&
    log "npm ci" && npm ci --no-audit --no-fund &&
    log "npm run build" && npm run build &&
    log "starting $APP" &&
    { pm2 delete "$APP" >/dev/null 2>&1 || true; } &&
    pm2 start npm --name "$APP" --cwd "$APP_DIR" -- start -- -H 127.0.0.1 -p "$PORT" >/dev/null &&
    pm2 save >/dev/null
}

healthy() {
  local code=""
  for _ in $(seq 1 30); do
    code="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/login" || true)"
    if [ "$code" -ge 200 ] 2>/dev/null && [ "$code" -lt 500 ]; then
      log "health check: HTTP $code"
      return 0
    fi
    sleep 2
  done
  echo "!!! health check failed (last HTTP ${code:-none})" >&2
  return 1
}

# The app is stopped while installing and building in its own folder; this
# also frees memory for the build. Guides being generated are stopped.
log "stopping $APP"
pm2 stop "$APP" >/dev/null 2>&1 || true

if build_and_start "$SHA" && healthy; then
  log "deployed ${SHA:0:12}"
  exit 0
fi

pm2 logs "$APP" --lines 40 --nostream 2>/dev/null || true
if [ "$PREV" != "$SHA" ]; then
  log "rolling back to ${PREV:0:12}"
  if build_and_start "$PREV" && healthy; then
    fail "deploy of ${SHA:0:12} failed; ${PREV:0:12} is running again"
  fi
  fail "deploy of ${SHA:0:12} failed and rollback to ${PREV:0:12} failed too"
fi
fail "deploy of ${SHA:0:12} failed"
```
