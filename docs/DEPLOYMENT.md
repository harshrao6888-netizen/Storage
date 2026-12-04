# Deployment

**Status:** live at https://drive.harsh-yadav.in since 2026-12-04 (see *Current deployment*). Every step below creates AWS resources or costs money; run it only with the owner's approval.

## Target topology (single EC2 instance)

```text
Internet ──443/80──▶ EC2 (Amazon Linux 2023, t4g.small, IMDSv2 required, no SSH: SSM Session Manager)
                     └─ docker compose (docker-compose.yml)
                        ├─ web  nginx-unprivileged (non-root, read-only FS)
                        │       TLS (Let's Encrypt), HSTS, CSP + security headers,
                        │       serves the SPA, proxies /api → api:5000 (internal network only)
                        └─ api  node:26-alpine (non-root `node`, read-only FS, all caps dropped)
                                AWS credentials: EC2 instance role via IMDSv2 (no access keys)
Browser ⇄ S3 (presigned URLs) · Browser ⇄ Cognito managed login · api → DynamoDB / S3 (role)
```

## What's in the repo

| File | Purpose |
|---|---|
| `backend/Dockerfile` | Multi-stage: compile TS → runtime with `dist/` + prod deps only; `USER node`; app files root-owned (read-only); healthcheck |
| `frontend/Dockerfile` | Multi-stage: build SPA (fails if source maps exist) → nginx-unprivileged; config rendered from templates at start |
| `frontend/nginx/templates-tls/` | **Production** config: HTTP→HTTPS redirect (ACME challenge exempt), TLS 1.2/1.3, HTTP/2, HSTS, CSP with `upgrade-insecure-requests` |
| `frontend/nginx/templates-http/` | Local/E2E testing only (plain HTTP) |
| `docker-compose.yml` | Hardened stack: `read_only`, `cap_drop: ALL`, `no-new-privileges`, memory/pid limits, API not published, log rotation |
| `infrastructure/iam/backend-runtime-policy.json` | Least-privilege role policy (see below) |
| `infrastructure/iam/ec2-trust-policy.json` | Lets EC2 assume the role |
| `infrastructure/iam/prod-bucket-policy.json` | HTTPS-only bucket policy |
| `infrastructure/server/` | Certificate renewal script + systemd timer |

**Verified locally:**
- **Images:** the API runs as uid 1000 (`node`) with read-only `/app` and no `.env` or keys inside the image; web runs as uid 101.
- **Hardening:** both start with a read-only root FS and all capabilities dropped.
- **TLS mode:** redirects to HTTPS, serves HTTP/2 + HSTS, refuses TLS 1.1.
- **Headers:** CSP and security headers are on every page; hashed assets are cached for a year; `sw.js`, the manifest and the shell revalidate.
- **E2E:** the full journey passes against the production web image with no CSP violations.

## Content-Security-Policy (production)

```text
default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline';
img-src 'self' blob: <S3_ORIGIN>; media-src 'self' blob: <S3_ORIGIN>; connect-src 'self' <S3_ORIGIN>;
font-src 'self'; worker-src 'self'; manifest-src 'self'; frame-src 'none'; frame-ancestors 'none';
object-src 'none'; base-uri 'none'; form-action 'self'; upgrade-insecure-requests
```

- **`'unsafe-inline'` is allowed for styles only.** UI libraries inject runtime `<style>` elements (e.g. scroll locking behind dialogs), and the E2E test showed these are blocked otherwise. Scripts remain `'self'`-only. With `img-src`/`connect-src` limited to the app and the bucket, injected CSS has no exfiltration channel.
- **`S3_ORIGIN`** is your bucket's virtual-hosted origin, e.g. `https://<bucket>.s3.<region>.amazonaws.com` (the form used by presigned URLs).

## IAM (production role, least privilege)

[infrastructure/iam/backend-runtime-policy.json](../infrastructure/iam/backend-runtime-policy.json) is derived from the AWS calls the code actually makes:

| Actions | Resource | Why |
|---|---|---|
| `s3:PutObject` | `<bucket>/users/*` | presigned POST, multipart create/part/complete |
| `s3:GetObject` | `<bucket>/users/*` | HeadObject, signature read, presigned GET |
| `s3:DeleteObject` | `<bucket>/users/*` | rejected/aborted uploads, permanent delete (adds a delete marker when versioned) |
| `s3:AbortMultipartUpload`, `s3:ListMultipartUploadParts` | `<bucket>/users/*` | multipart abort/verification |
| `s3:ListBucket` | `<bucket>` (**unconditioned**) | Without it, HeadObject on a missing key returns **403 instead of 404**, so "not uploaded yet" would surface as a 500. A prefix condition does not help, because HeadObject requests carry no `s3:prefix`. |
| `dynamodb:GetItem/PutItem/UpdateItem/DeleteItem/Query/ConditionCheckItem` | table + `/index/*` | items, indexes, transactional preconditions |
| `logs:CreateLogStream`, `logs:PutLogEvents` | `/personal-drive/prod` log group | only if using the `awslogs` driver |

**Deliberately absent:**
- `s3:GetObjectVersion` and `s3:DeleteObjectVersion`, so the backend cannot destroy old versions
- all bucket configuration actions
- `dynamodb:Scan` and table administration
- KMS (the bucket uses SSE-S3)
- IAM

The diagnostics scripts (`check:s3`, `check:upload`, `check:multipart`) are for development only and are not part of the image.

## Step by step (after approval)

1. **Production data plane (separate from dev):**
   - a new private bucket with Block Public Access on, Object Ownership "Bucket owner enforced", default SSE-S3, versioning on, CORS from `s3-cors.json` with your **https** origin, the lifecycle rule from `s3-lifecycle.json`, and the bucket policy from `iam/prod-bucket-policy.json`
   - deploy the CloudFormation stack with `EnvName=prod`, `AppOrigin=https://<domain>` and `EnablePointInTimeRecovery=true`, leaving `BackendIamUserName` **empty**
2. **IAM role:** create role `personal-drive-prod` with `iam/ec2-trust-policy.json` and attach `iam/backend-runtime-policy.json` (placeholders filled in). Create an instance profile for it. Also attach `AmazonSSMManagedInstanceCore` for Session Manager access (no SSH keys).
3. **EC2:**
   - Instance: t4g.small on Amazon Linux 2023 (arm64; both images build for arm64), 20 GB gp3 encrypted, with the instance profile from step 2.
   - **Metadata:** set `HttpTokens=required` (IMDSv2) and **`HttpPutResponseHopLimit=2`**, which containers need in order to reach IMDS.
   - **Security group:** inbound 443 and 80 from anywhere, and **no port 22**. Outbound is the default.
   - **Elastic IP and DNS:** attach an Elastic IP and point an A record for `<domain>` at it.
4. **Install** (Amazon Linux 2023; in the Session Manager terminal):
   ```bash
   sudo dnf update -y && sudo dnf install -y docker git && sudo systemctl enable --now docker
   # Docker Compose plugin — pick the binary matching `uname -m` (x86_64 or aarch64):
   sudo mkdir -p /usr/local/lib/docker/cli-plugins
   sudo curl -fsSL https://github.com/docker/compose/releases/latest/download/docker-compose-linux-$(uname -m) \
     -o /usr/local/lib/docker/cli-plugins/docker-compose && sudo chmod +x /usr/local/lib/docker/cli-plugins/docker-compose
   # 2 GB swap: building the images needs more than 1–2 GB RAM
   sudo dd if=/dev/zero of=/swapfile bs=1M count=2048 && sudo chmod 600 /swapfile && sudo mkswap /swapfile \
     && sudo swapon /swapfile && echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
   sudo git clone https://github.com/<owner>/<repo>.git /opt/personal-drive
   ```
   An "Exec format error" from Compose means the wrong architecture was downloaded (check `uname -m`).
5. **TLS.** Amazon Linux 2023 has no certbot package, so certbot runs in Docker. Port 80 must be free, so stop `web` if it is running:
   ```bash
   sudo mkdir -p /var/www/certbot /etc/letsencrypt
   sudo docker run --rm -p 80:80 -v /etc/letsencrypt:/etc/letsencrypt certbot/certbot certonly --standalone \
     -d <domain> --agree-tos --no-eff-email -m <your real email>
   # nginx runs as non-root uid/gid 101: give that group read access to the key (and nobody else).
   sudo chgrp -R 101 /etc/letsencrypt/live /etc/letsencrypt/archive
   sudo chmod 750 /etc/letsencrypt/live /etc/letsencrypt/archive /etc/letsencrypt/live/<domain> /etc/letsencrypt/archive/<domain>
   sudo sh -c 'chmod 640 /etc/letsencrypt/archive/<domain>/privkey*.pem'   # run the glob as root
   ```
   - Confirm "Successfully received certificate" before continuing. A placeholder email is rejected.
   - `sudo sh -c` matters on the last line: the wildcard must be expanded by root, because the folder is root-only.
   - **Renewal:** install [infrastructure/server/renew-drive-cert.sh](../infrastructure/server/renew-drive-cert.sh) as `/usr/local/bin/renew-drive-cert.sh` (chmod 700). Copy the `.service` and `.timer` files to `/etc/systemd/system/`, then run `systemctl daemon-reload && systemctl enable --now renew-drive-cert.timer`. Test with `certbot renew --webroot -w /var/www/certbot --dry-run` (in the certbot container).
6. **Configuration** (on the server only). Create `backend/.env.production` with `chmod 600`, owned by root. Prompting with `read -s` keeps secrets off the screen and out of the shell history:
   ```env
   AWS_REGION=…
   S3_BUCKET_NAME=…
   S3_KEY_PREFIX=…               # must match the prefix existing objects use (currently dev/)
   CORS_ALLOWED_ORIGINS=https://<domain>
   APP_ORIGIN=https://<domain>
   COGNITO_USER_POOL_ID=…  COGNITO_CLIENT_ID=…  COGNITO_CLIENT_SECRET=…  COGNITO_DOMAIN=https://…
   SESSION_SECRET=<openssl rand -base64 48>
   DYNAMODB_TABLE_NAME=…
   AUTH_ALLOWED_EMAILS=<your email>
   # NO AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY: the instance role provides credentials.
   ```
   Put `SERVER_NAME=<domain>` and `S3_ORIGIN=https://<bucket>.s3.<region>.amazonaws.com` in `/opt/personal-drive/.env` (not secret; read by compose).
   (Optional, recommended: keep `COGNITO_CLIENT_SECRET` and `SESSION_SECRET` in SSM Parameter Store as SecureString and render the file at boot.)
7. **Build and start.** On small instances, build the images one at a time, then start:
   ```bash
   sudo docker build -t personal-drive-api:latest backend
   sudo docker build -t personal-drive-web:latest frontend
   sudo docker compose up -d && sleep 20 && sudo docker compose ps
   ```
   Both services must show `Up … (healthy)`. **`Restarting` is not healthy**: check `sudo docker compose logs --tail=20 web`. The common causes are a missing certificate (`No such file`) or key permissions (`Permission denied`).
8. **Smoke test:**
   - `curl -I https://<domain>` shows HSTS and CSP.
   - Sign in with MFA, then upload, preview, download, trash and restore a test file.
   - Confirm `docker compose logs api` contains no secrets, names or URLs.

## Current deployment (2026-12-04)

`https://drive.harsh-yadav.in` runs on one EC2 instance in ap-southeast-2. By the owner's choice it **shares** the dev bucket, the `personal-drive-dev` Cognito pool (with `SecondAppOrigin` set) and the `PersonalDrive-dev` table, using `S3_KEY_PREFIX=dev/`. The server uses the `personal-drive-server` IAM role (S3 limited to `dev/users/*`, the table's metadata policy, SSM). Consequence: the long-lived keys on the development laptop can reach the same data. Moving development to its own bucket/stack is recommended before storing irreplaceable media.

## Updating

`git pull && docker compose build && docker compose up -d`. Containers are stateless; data lives in S3 and DynamoDB. Review `npm audit` and base-image updates monthly (`docker pull node:26-alpine nginxinc/nginx-unprivileged:1.30-alpine`, then rebuild).

## CloudWatch monitoring (recommended; small cost)

- **Logs:** switch the compose `logging` driver to `awslogs` (`awslogs-group: /personal-drive/prod`, `awslogs-region`) with 30-day retention. Logs are JSON; secrets, URLs and names are redacted.
- **Alarms:**
  - EC2 status check failed
  - CPU > 80% for 15 minutes
  - a metric filter on `"level":"error"` > 5 per 5 minutes
  - a metric filter on `RATE_LIMITED` spikes
  - DynamoDB `ThrottledRequests` > 0
  - S3 4xx spikes
  - AWS Budgets at 50/80/100%

## Backup and recovery

| Risk | Recovery |
|---|---|
| Accidental delete or overwrite | S3 versioning (noncurrent versions retained); app trash |
| Bucket/account compromise or region loss | Optional S3 Replication to a bucket in another account/region (doubles storage cost; approve separately) |
| DynamoDB corruption | PITR (35 days) restores to a new table; switch `DYNAMODB_TABLE_NAME` |
| Instance loss | Re-create from these steps: it holds no data, only the role, certs and `.env.production` |
| Lost authenticator (MFA) | Cognito console → user → reset MFA (admin) |
| Metadata/S3 drift after partial failures | Repeat the user action (all cascades are resumable); a reconciliation script comparing `users/*/originals/*` with metadata is listed as future work |
