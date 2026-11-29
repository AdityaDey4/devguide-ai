# CI: Jenkins (local, in Docker)

**Product:** DevGuide AI
**Document version:** 1.0
**Related:** 06-Deployment-AWS.md, `.github/workflows/ci.yml`

---

## 1. Overview

Jenkins runs on this machine in Docker and runs the same checks as GitHub Actions: format, lint, typecheck, build and unit tests. Deploy stages come later, once CI is green here.

| Part | What is used |
|---|---|
| Image | `jenkins/jenkins:2.580.3-lts-jdk21` + Node 22 (from `node:22-bookworm-slim`), built from `jenkins/Dockerfile` |
| Plugins | `jenkins/plugins.txt` (Pipeline, Multibranch, Git, GitHub Branch Source, SSH Agent, Stage/Graph view, Timestamper) |
| Pipeline | `Jenkinsfile` at the repo root |
| Data | Docker volume `jenkins_jenkins_home` (jobs, builds, npm cache) |
| UI | `http://localhost:8080`, bound to `127.0.0.1` only |
| Local repo | Mounted read-only at `/repo` inside the container |

### Flow

```
git commit (local)  ──►  Jenkins scans /repo (local branches)   ─┐
git push (GitHub)   ──►  Jenkins scans GitHub (pushed branches) ─┤
                                                                 ▼
             checkout → npm ci → format → lint → typegen + typecheck → build → test
```

GitHub webhooks cannot reach `localhost`, so Jenkins finds new commits by scanning on a timer (or when you click **Scan Now**).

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

## 4. Create the pipeline job

**New Item → name `devguide-ai` → Multibranch Pipeline → OK.**

Under **Branch Sources → Add source**, pick one of these (or add both as two jobs):

| Source | Settings | Use it to |
|---|---|---|
| **Git** (local) | Project Repository: `file:///repo` | Test branches you have committed but not pushed |
| **GitHub** | Repository HTTPS URL: `https://github.com/AdityaDey4/devguide-ai.git`, no credentials (public repo) | Build what is on GitHub, including PRs |

Then:
- **Build Configuration:** by Jenkinsfile, script path `Jenkinsfile`.
- **Scan Multibranch Pipeline Triggers:** tick **Periodically if not otherwise run**, interval 1 minute (local) or 5 minutes (GitHub).
- **Save.** Jenkins scans, creates one job per branch that has a `Jenkinsfile`, and builds it.

Only branches that contain the `Jenkinsfile` show up. The local source sees **committed** changes only; uncommitted edits are not built.

Without credentials, GitHub allows 60 API calls an hour, which is enough for a few scans an hour. For more, add a GitHub personal access token (read-only, public repos) as a **Username with password** credential and select it in the source.

---

## 5. The pipeline

| Stage | Command |
|---|---|
| Install | `npm ci` |
| Format | `npm run format:check` |
| Lint | `npm run lint` |
| Typecheck | `npx next typegen && npm run typecheck` |
| Build | `npm run build` |
| Test | `npm test` (offline unit tests) |

Placeholder Supabase values are set in the `Jenkinsfile`, as in `ci.yml`. No real secrets are stored in Jenkins at this stage. A new build of the same branch aborts the older one; builds time out after 20 minutes.

---

## 6. Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `Cannot connect to the Docker daemon` | Docker Desktop is not running |
| Port 8080 already in use | Change the left side of `127.0.0.1:8080:8080` in `jenkins/docker-compose.yml` |
| Local source: `file:///repo` checkout refused | `JAVA_OPTS` with `ALLOW_LOCAL_CHECKOUT=true` is missing; recreate the container with `up -d` |
| Local source: `detected dubious ownership` | The image's `safe.directory '*'` setting is missing; rebuild with `--build` |
| A branch does not appear | It has no `Jenkinsfile`, or (local source) it is not committed. Click **Scan Multibranch Pipeline Now** |
| Build ends with `Killed` | Docker Desktop memory too low for `next build`; raise it in Docker Desktop → Settings → Resources |
| GitHub scan: `API rate limit exceeded` | Add a GitHub token credential (section 4) |

**Logs**

```powershell
docker logs devguide-jenkins --tail 50
```
