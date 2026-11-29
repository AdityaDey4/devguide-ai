# Deployment: AWS (test environment)

**Product:** DevGuide AI
**Document version:** 1.0
**Related:** 03-Architecture.md (section 9, option B)

---

## 1. Overview

A single EC2 server runs the Next.js app with **pm2**, behind **nginx** for HTTPS. Database, auth and Realtime come from **Supabase Cloud**.

| Part | What is used |
|---|---|
| Server | AWS EC2, Ubuntu 24.04, t3.small, 20 GB gp3, 4 GB swap |
| App process | Node 22 (nvm) + pm2, `next start` on `127.0.0.1:3000` |
| Reverse proxy and HTTPS | nginx + certbot (Let's Encrypt) |
| Domain | `devguide.adityadey.xyz`, an A record at GoDaddy |
| Database, auth, Realtime | Supabase Cloud |
| Sign-in | GitHub OAuth through Supabase |

**Why a server and not serverless (Amplify, Lambda, App Runner):** `/api/search` and `/api/runs/[id]` keep generating a guide after the response is sent (`after()`, `maxDuration = 300`), and a guide can take 2–6 minutes. Serverless platforms may stop or throttle that background work. A long-running `next start` process has no such limit.

### Request flow

```
Browser ──https (443)──► nginx ──http://127.0.0.1:3000──► Next.js app (pm2)
   │      http (80) ──► nginx redirects to https            │
   │                                                         ├──HTTPS──► Supabase API (auth, tables, RPC)
   │                                                         ├──Postgres (session pooler)──► Supabase DB (LangGraph checkpointer)
   │                                                         └──HTTPS──► OpenAI / Tavily / Context7 / LangSmith / Sentry
   ├──HTTPS──► Supabase Realtime (run progress, straight from the browser)
   └──Sign-in: Browser → Supabase → GitHub → Supabase → https://devguide.adityadey.xyz/auth/callback
```

---

## 2. Supabase Cloud

1. Create a project at supabase.com in a region close to the EC2 region. Save the database password.
2. Push the migrations from the `caching` branch (the one that has every migration). The CLI targets the local stack by default, so pass `--remote`:
   ```powershell
   npx supabase login
   npx supabase link --project-ref <project-ref>
   npx supabase db push --remote
   ```
3. **Grants.** Local Supabase grants table access to `anon`, `authenticated` and `service_role` on its own; the hosted project does not. Migration `20261126083812_grant_api_roles.sql` adds those grants. Without it, every query fails with `permission denied for table ...`. RLS policies still decide which rows each user can see.
4. Copy these values for the env file:
   - **Settings → API:** project URL, `anon` key, `service_role` key.
   - **Connect → Session pooler:** the connection string on port **5432**, with the user `postgres.<project-ref>`. This is `DATABASE_URL`. Do not use the direct `db.<ref>.supabase.co` address: it is IPv6 only and EC2 has no IPv6 (`connect ENETUNREACH`). Do not use port 6543 (transaction pooler); the checkpointer needs session mode.
5. **Authentication → URL Configuration:**
   - Site URL: `https://devguide.adityadey.xyz`
   - Redirect URLs: `https://devguide.adityadey.xyz/**`
6. **Database → Publications:** check that `supabase_realtime` includes `run_events`.

### GitHub OAuth

A GitHub OAuth app allows one callback URL, so the cloud project has its own app, separate from the one used for local development (`http://127.0.0.1:54321/auth/v1/callback`).

- GitHub → Settings → Developer settings → OAuth Apps → New:
  - Homepage URL: `https://devguide.adityadey.xyz`
  - Callback URL: `https://<project-ref>.supabase.co/auth/v1/callback`
- Supabase → Authentication → Providers → GitHub: enable, paste the Client ID and Secret.

The callback points to Supabase, so it never changes when the server's IP changes.

---

## 3. EC2 instance

1. **EC2 → Launch instance:** Ubuntu Server 24.04 LTS, t3.small, 20 GB gp3, a new RSA key pair (`devguide-key.pem`), **Auto-assign public IP: Enabled**.
2. **Security group inbound rules:**

   | Type | Port | Source |
   |---|---|---|
   | SSH | 22 | My IP |
   | HTTP | 80 | 0.0.0.0/0 |
   | HTTPS | 443 | 0.0.0.0/0 |

   Port 3000 stays closed; only nginx reaches the app.
   - **Port 80 must be open to 0.0.0.0/0.** Let's Encrypt verifies the domain (and later renews the certificate) over port 80 from IPs it does not publish, so "My IP" blocks certbot. nginx then redirects browsers to HTTPS.
   - **Port 443 is for the people using the site.** certbot does not need it. Use 0.0.0.0/0 if others will test the app, or "My IP" if only you will.
3. **No Elastic IP.** The public IP changes on every stop and start (not on reboot). See section 9.
4. Set an **AWS Budget** alert (e.g. $10 a month).

### Connect from Windows

```powershell
icacls .\devguide-key.pem /inheritance:r /grant:r "$($env:USERNAME):(R)"
ssh -i .\devguide-key.pem ubuntu@devguide.adityadey.xyz
```

---

## 4. Server setup

```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y git nginx certbot python3-certbot-nginx

# 4 GB swap: next build runs out of memory on 2 GB without it
sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab

# Node 22 and pm2
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
source ~/.bashrc
nvm install 22
npm install -g pm2
pm2 install pm2-logrotate
```

---

## 5. App code and environment

```bash
cd ~
git clone https://github.com/AdityaDey4/devguide-ai.git
cd devguide-ai
git checkout caching   # the branch whose migrations were pushed
```

Create `~/devguide-ai/.env.production` (`chmod 600`, never committed). `next build` and `next start` read it on their own.

```bash
NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
DATABASE_URL=postgresql://postgres.<project-ref>:<db-password>@aws-0-<region>.pooler.supabase.com:5432/postgres

LLM_PROVIDER=openai
OPENAI_API_KEY=
ANTHROPIC_API_KEY=
LLM_MODEL_LARGE=
LLM_MODEL_SMALL=
EMBEDDING_MODEL=text-embedding-3-small
RERANK_MODEL=gpt-4o-mini

TAVILY_API_KEY=
CONTEXT7_API_KEY=

LANGSMITH_API_KEY=
LANGSMITH_TRACING=false
LANGSMITH_PROJECT=devguide-ai
SENTRY_DSN=
NEXT_PUBLIC_SENTRY_DSN=
```

**After changing env values:**

| Changed | Run |
|---|---|
| Any `NEXT_PUBLIC_*` (written into the code at build time) | `npm run build && pm2 restart devguide` |
| Anything else | `pm2 restart devguide` |

To load the knowledge base (the `ingest` script reads `.env.local` by default):

```bash
npx tsx --env-file=.env.production scripts/ingest.ts
```

---

## 6. Build and run with pm2

```bash
cd ~/devguide-ai
npm ci
npm run build
pm2 start npm --name devguide -- start -- -H 127.0.0.1
pm2 save
pm2 startup
```

`pm2 startup` only **prints** a command (`sudo env PATH=... pm2 startup systemd -u ubuntu --hp /home/ubuntu`). Run that printed command, then `pm2 save` again. Without it, pm2 does not come back after a reboot and nginx returns 502.

Check: `systemctl is-enabled pm2-ubuntu` prints `enabled`, and `curl -I http://127.0.0.1:3000` returns 200 or a redirect.

Run one instance (fork mode, the default), not cluster mode: guide runs live in the process's memory.

---

## 7. Domain (GoDaddy)

GoDaddy → My Products → Domains → `adityadey.xyz` → DNS → Add New Record:

| Type | Name | Value | TTL |
|---|---|---|---|
| A | `devguide` | EC2 public IPv4 | 600 (lowest) |

Check with `nslookup devguide.adityadey.xyz`.

GoDaddy's DNS API is limited to large accounts, so the record is updated by hand when the IP changes (section 9).

---

## 8. nginx and HTTPS

`/etc/nginx/sites-available/devguide`:

```nginx
server {
    listen 80;
    server_name devguide.adityadey.xyz;

    client_max_body_size 10m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;

        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade           $http_upgrade;
        proxy_set_header Connection        "upgrade";

        # Streamed chat replies arrive word by word
        proxy_buffering off;
        proxy_cache off;

        # Supabase session cookies make large response headers (502 on /auth/callback without these)
        proxy_buffer_size        128k;
        proxy_buffers            4 256k;
        proxy_busy_buffers_size  256k;

        # Long routes allow up to 300s
        proxy_read_timeout 310s;
        proxy_send_timeout 310s;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/devguide /etc/nginx/sites-enabled/
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx

sudo certbot --nginx -d devguide.adityadey.xyz   # choose redirect to HTTPS
sudo certbot renew --dry-run                     # renewal runs on its own
```

certbot adds the `listen 443 ssl` block and the HTTP → HTTPS redirect to the same file. Later edits to the proxy settings go in the `location /` of the 443 block.

---

## 9. Stopping and starting the instance

A stop and start gives a **new public IP**. A reboot keeps the same IP.

1. Copy the new **Public IPv4 address** from EC2 → Instances.
2. GoDaddy DNS: edit the `devguide` A record to the new IP. Wait about 10 minutes and check with `nslookup devguide.adityadey.xyz`.
3. If your own internet IP changed, update the SSH rule (port 22, My IP) in the security group.

Nothing else changes: the hostname, certificate, nginx config and Supabase URLs stay the same, and pm2 starts the app on boot. Check with `pm2 status`.

---

## 10. Deploying updates

```bash
cd ~/devguide-ai
git pull
npm ci
npm run build
pm2 restart devguide
```

A restart interrupts guides being generated, so deploy between test runs. New migrations: `npx supabase db push --remote` from the development machine. Database-only changes need no rebuild.

---

## 11. Checks after deploying

- [ ] `http://devguide.adityadey.xyz` redirects to `https://`.
- [ ] GitHub sign-in returns to `https://devguide.adityadey.xyz/search`.
- [ ] A new search shows live progress and ends on a guide; reloading mid-run still shows progress.
- [ ] Chat answers stream in word by word.
- [ ] The copy button on code blocks works (needs HTTPS).
- [ ] `pm2 logs devguide` shows no errors.

---

## 12. Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `next: not found` on build | Dependencies not installed: run `npm ci` |
| Build ends with `Killed` | Out of memory: check swap with `free -h` |
| 502 Bad Gateway on every page | App not running: `pm2 status`, `pm2 logs devguide`. After a reboot, see section 6 (`pm2 startup`) |
| 502 only on `/auth/callback` | Response headers too large: add the `proxy_buffer_size` lines (section 8). Check `/var/log/nginx/error.log` for `upstream sent too big header` |
| 504 on search or run routes | `proxy_read_timeout` missing |
| Chat reply appears all at once | `proxy_buffering off` missing |
| Sign-in lands on `localhost:3000` | Supabase Site URL or Redirect URLs not updated, or not saved |
| `permission denied for table ...` | Grants migration not applied to the cloud project (section 2, step 3) |
| `connect ENETUNREACH <IPv6 address>:5432` | `DATABASE_URL` uses the direct address: switch to the session pooler (section 2, step 4) |
| `supabase db push`: "Remote migration versions not found" | Wrong branch checked out (use `caching`), or `--remote` missing |
| certbot: `Timeout during connect` | Port 80 not open to 0.0.0.0/0, or the A record points to an old IP |
| Env change has no effect | `NEXT_PUBLIC_*` needs a rebuild; others need `pm2 restart devguide` |
| Guide fails but nothing in Sentry or LangSmith | Background errors are caught and shown on the run, so Sentry does not see them, and LangSmith traces start only once the graph runs. Read `pm2 logs devguide` |

**Logs**

```bash
pm2 logs devguide --lines 50
sudo tail -n 50 /var/log/nginx/error.log
```

---

## 13. Cost and shutdown

- **Pause:** EC2 → Instance state → Stop. Only the 20 GB disk keeps billing (about $2 a month).
- **Remove everything:** terminate the instance, delete the security group, and delete or pause the Supabase project. Remove the `devguide` A record at GoDaddy.
- Supabase free projects pause after a week of no use; restore them from the dashboard.
