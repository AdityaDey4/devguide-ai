# CI: Jenkins (local, in Docker)

**Product:** DevGuide AI
**Document version:** 1.0
**Related:** 06-Deployment-AWS.md, `.github/workflows/ci.yml`

---

## 1. Overview

Jenkins runs on this machine in Docker. On every branch it runs the same checks as GitHub Actions: format, lint, typecheck, build and unit tests. On `main` it then asks for approval, pushes new Supabase migrations and deploys to the EC2 server from 06-Deployment-AWS.md (sections 6–10).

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
                                                                 │ main only
                                                                 ▼
             approve → supabase db push → ship + build on EC2 → health check → smoke test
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

Placeholder Supabase values are set in the `Jenkinsfile`, as in `ci.yml`; the checks never use real secrets. A new build of the same branch aborts the older one, including one waiting for deploy approval. Builds time out after 60 minutes.

---

## 6. Deploy (main only)

```
CI stages pass
   ▼
Approve deploy   Jenkins pauses: click "Deploy" within 15 minutes, or the build is aborted
   ▼
Migrate          npx supabase db push --remote=<ref>: only migrations the cloud project lacks
   ▼
Deploy           git archive HEAD ──ssh──► ~/devguide/releases/<sha>/
                 ssh: bash releases/<sha>/deploy/deploy.sh <sha>
                   npm ci, npm run build   (the old release keeps serving)
                   pm2 restart on the new release
                   health check http://127.0.0.1:3000/login, up to 60 s
                     ok   → current -> releases/<sha>, old releases pruned
                     fail → pm2 back on the previous release, build fails
   ▼
Smoke test       curl https://devguide.adityadey.xyz/login (DNS, nginx, HTTPS)
```

- The server gets the **exact commit that passed CI** as a tarball. It does not `git pull`, so it needs no GitHub access, and unpushed local commits deploy too.
- `deploy/deploy.sh` is versioned with the code and shipped inside each release.
- The restart still stops guides that are generating; that is why the approval step is there.
- Migrations run before the new code goes live. Keep them backward compatible (add columns and tables; drop things in a later release), because if the deploy fails the old code runs against the new schema.
- A release with `node_modules` and `.next` is about 1 GB. Three releases plus the current and previous one are kept.

To deploy: merge into `main` and commit. Within a minute Jenkins builds `main`. Open the build (it shows **Paused for Input**) and click **Deploy**.

---

## 7. One-time server setup

The deploy moves the app from `~/devguide-ai` (06-Deployment-AWS.md, section 5) to a releases layout. On the server:

```bash
mkdir -p ~/devguide/releases ~/devguide/shared
cp ~/devguide-ai/.env.production ~/devguide/shared/.env.production
chmod 600 ~/devguide/shared/.env.production
```

The first deploy replaces the old `devguide` pm2 process with one running from `~/devguide/releases/<sha>` and runs `pm2 save`, so it comes back after a reboot. Once it works, `~/devguide-ai` can be removed. From then on:

| Task | Command (on the server) |
|---|---|
| Change env values | Edit `~/devguide/shared/.env.production`, then `pm2 restart devguide` (a `NEXT_PUBLIC_*` change needs a new deploy, since it is built in) |
| Load the knowledge base | `cd ~/devguide/current && npx tsx --env-file=.env.production scripts/ingest.ts` |
| Logs | `pm2 logs devguide` |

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

Releases still on disk switch back without a rebuild:

```bash
ls -1t ~/devguide/releases
bash ~/devguide/current/deploy/deploy.sh <older-sha>
```

From Jenkins: open an older `main` build → **Replay** → Run. It re-ships that commit, and `deploy.sh` skips the build if the release is still on disk. Migrations are not rolled back; undo a schema change with a new migration.

---

## 10. Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `Cannot connect to the Docker daemon` | Docker Desktop is not running |
| Port 8080 already in use | Change the left side of `127.0.0.1:8080:8080` in `jenkins/docker-compose.yml` |
| Local source: `file:///repo` checkout refused | `JAVA_OPTS` with `ALLOW_LOCAL_CHECKOUT=true` is missing; recreate the container with `up -d` |
| Local source: `detected dubious ownership` | The image's `safe.directory '*'` setting is missing; rebuild with `--build` |
| A branch does not appear | It has no `Jenkinsfile`, or (local source) it is not committed. Click **Scan Multibranch Pipeline Now** |
| Build ends with `Killed` | Docker Desktop memory too low for `next build`; raise it in Docker Desktop → Settings → Resources |
| GitHub scan: `API rate limit exceeded` | Add a GitHub token credential (section 4) |
| `Could not find credentials entry with ID ...` | Credential missing or ID misspelt (section 8) |
| Deploy: `Host key verification failed` | The server's host key changed since the first deploy (server rebuilt, or not your server). If you rebuilt it, clear the old key (section 8) |
| Deploy: `Connection timed out` on port 22 | Your IP changed: update the SSH rule in the security group, or the A record points to an old IP |
| Deploy: `.env.production is missing` | One-time server setup not done (section 7) |
| Deploy: `health check failed` | The new release did not answer below HTTP 500; the previous one is running again. The pm2 log lines printed in the build log show why |
| Migrate: `password authentication failed` | Wrong `supabase-db-password` |

**Logs**

```powershell
docker logs devguide-jenkins --tail 50
```
