# AWS Setup

> **Nothing in this document has been applied.** Every step below is manual and needs your approval. The app never changes AWS infrastructure, bucket policies or IAM by itself. Replace `<BUCKET>`, `<REGION>`, `<ACCOUNT_ID>`, `<DEV_ORIGIN>` and `<PROD_ORIGIN>` with your values. Never paste real values into this repo.

## 0. Current state (verified 2026-12-02 with `npm run check:s3`)

| Item | Status |
|---|---|
| S3 bucket reachable with backend credentials (`HeadBucket`) | ✅ PASS |
| Upload/verify/download/delete under `dev/` (`npm run check:upload`, synthetic file) | ✅ PASS: existing IAM policy allows it; S3 enforces checksum, size, type and key |
| Multipart create/part/list/complete/abort under `dev/` (`npm run check:multipart`, synthetic ~5 MB) | ✅ PASS: existing IAM policy allows it, including `AbortMultipartUpload` and `ListMultipartUploadParts`; no IAM change needed |
| Encryption, Block Public Access, Object Ownership, policy status, versioning, CORS, lifecycle | ⛔ DENIED to the backend identity. This is expected least privilege, so verify manually (below). |
| Cognito user pool | Not created. Template ready: `infrastructure/cloudformation/personal-drive.yaml` (§7) |
| DynamoDB table | Not created. Same template |
| EC2 / IAM role | Not created |

## 1. Environment variables (backend)

| Name | Required | Default | Purpose |
|---|---|---|---|
| `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` | local dev only | — | Read by the AWS SDK credential chain. **Never set in production** (use the IAM role). |
| `AWS_REGION` | yes | — | Bucket and services region |
| `S3_BUCKET_NAME` | yes | — | Existing private bucket |
| `PORT` | no | `5000` | API port |
| `HOST` | no | `127.0.0.1` | Bind address (use `0.0.0.0` only inside a container behind Nginx) |
| `NODE_ENV` | no | `development` | `development` / `test` / `production` |
| `LOG_LEVEL` | no | `info` | pino level |
| `S3_KEY_PREFIX` | no | `""` | Isolation prefix for dev/test objects, e.g. `dev/`. **Recommended: `dev/` locally.** |
| `CORS_ALLOWED_ORIGINS` | no | `http://localhost:5173` | Comma-separated exact origins (https required in production) |
| `TRUST_PROXY` | no | `0` | Reverse-proxy hops to trust (`1` behind Nginx) |
| `RATE_LIMIT_WINDOW_MS` / `RATE_LIMIT_MAX` | no | `900000` / `2000` | Global per-IP API limit (galleries and bulk uploads make many requests). Login has its own 30 / 15 min limit; upload initiation 1000 / 15 min per user. |
| `REQUEST_TIMEOUT_MS` | no | `30000` | Per-request timeout |
| `MAX_SINGLE_UPLOAD_BYTES` | no | `104857600` | Files below this use one request; larger ones use multipart |
| `MAX_FILE_SIZE_BYTES` | no | `21474836480` | Largest file accepted (20 GiB) |
| `MULTIPART_PART_SIZE_BYTES` | no | `16777216` | Preferred part size (16 MiB; raised automatically to stay ≤ 10,000 parts) |
| `MULTIPART_SESSION_TTL_HOURS` | no | `24` | How long a large upload may take before it expires |
| `UPLOAD_URL_TTL_SECONDS` | no | `900` | Presigned upload form / part URL validity |
| `DOWNLOAD_URL_TTL_SECONDS` | no | `300` | Download and image/PDF preview link validity |
| `MEDIA_URL_TTL_SECONDS` | no | `1800` | Video/audio playback link validity |

**Phase 2 (required; the API refuses to start without them):**

| Name | Required | Default | Purpose |
|---|---|---|---|
| `COGNITO_USER_POOL_ID` | yes | — | Stack output `CognitoUserPoolId` |
| `COGNITO_CLIENT_ID` | yes | — | Stack output `CognitoClientId` |
| `COGNITO_CLIENT_SECRET` | yes | — | **Secret.** Cognito console → App client → Client secret. Backend only. |
| `COGNITO_DOMAIN` | yes | — | Stack output `CognitoDomain` (https origin) |
| `APP_ORIGIN` | yes | — | SPA origin, e.g. `http://localhost:5173` (https in production). Callback = `APP_ORIGIN/api/v1/auth/callback`, sign-out = `APP_ORIGIN/signed-out` |
| `SESSION_SECRET` | yes | — | **Secret.** ≥ 32 random chars: `openssl rand -base64 48`. Rotating it invalidates CSRF tokens and in-flight logins. |
| `DYNAMODB_TABLE_NAME` | yes | — | Stack output `DynamoDbTableName` |
| `SESSION_IDLE_TIMEOUT_MINUTES` | no | `60` | Idle expiry |
| `SESSION_ABSOLUTE_TIMEOUT_HOURS` | no | `12` | Absolute expiry |
| `AUTH_ALLOWED_EMAILS` | no | (empty) | Optional comma-separated allowlist of **verified** emails (defence in depth on top of admin-only sign-up) |
| `DEFAULT_STORAGE_LIMIT_BYTES` | no | `107374182400` | Quota given to a new profile (100 GiB) |

## 2. Verify bucket security (console, admin identity)

Check in **S3 → bucket → Permissions / Properties**:

- [ ] **Block Public Access**: all four settings ON (also at the account level)
- [ ] **Object Ownership**: *Bucket owner enforced* (ACLs disabled)
- [ ] **Default encryption**: SSE-S3 (AES-256)
- [ ] **Bucket policy**: not public; ideally contains the HTTPS-only statement below
- [ ] **Versioning**: recommended ON for irreplaceable media (see §6)

### Recommended: HTTPS-only bucket policy (approve before applying)

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Sid": "DenyInsecureTransport",
    "Effect": "Deny",
    "Principal": "*",
    "Action": "s3:*",
    "Resource": ["arn:aws:s3:::<BUCKET>", "arn:aws:s3:::<BUCKET>/*"],
    "Condition": { "Bool": { "aws:SecureTransport": "false" } }
  }]
}
```

## 3. S3 CORS (required for browser uploads; **updated in Phase 5**)

Browsers upload straight to S3, so S3 must allow requests from your app's address. Phase 5 adds `PUT` (large-file parts) and the `x-amz-checksum-sha256` header. The rule is in [infrastructure/s3-cors.json](../infrastructure/s3-cors.json):

```json
[
  {
    "ID": "personal-drive-browser-uploads",
    "AllowedOrigins": ["http://localhost:5173"],
    "AllowedMethods": ["POST", "PUT", "GET", "HEAD"],
    "AllowedHeaders": ["content-type", "x-amz-checksum-sha256"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 600
  }
]
```

**Apply (console):** S3 → your bucket → **Permissions** → **Cross-origin resource sharing (CORS)** → **Edit** → replace with the JSON → **Save changes**.

- CORS does **not** make anything public. It only tells browsers which website may *talk to* S3; every request still needs a valid presigned signature.
- Never use `"*"` as an origin. For production, add your https domain to `AllowedOrigins`.

## 4. Lifecycle rule: abort incomplete multipart uploads (recommended in Phase 5)

Unfinished multipart uploads keep their parts (billed as storage) and are **invisible** in the S3 console's object list. The app aborts them on cancel, failure and expiry, but a closed laptop can leave some behind. This rule cleans them up after 7 days. It's in [infrastructure/s3-lifecycle.json](../infrastructure/s3-lifecycle.json):

```json
{ "Rules": [{ "ID": "abort-incomplete-multipart-7d", "Status": "Enabled", "Filter": { "Prefix": "" },
              "AbortIncompleteMultipartUpload": { "DaysAfterInitiation": 7 } }] }
```

**Apply (console):** S3 → bucket → **Management** → **Create lifecycle rule** → name `abort-incomplete-multipart-7d` → **Apply to all objects in the bucket** (acknowledge) → under *Lifecycle rule actions* tick only **Delete expired object delete markers or incomplete multipart uploads** → **Delete incomplete multipart uploads**, 7 days → **Create rule**.

It only affects *unfinished* uploads. It never touches completed files or old versions. **No storage-class transitions and no expiration rules.**

## 5. IAM: least-privilege policy for the backend

The existing `PersonalDriveS3AccessPolicy` was not modified and could not be read by the app. Compare it with this target. **Do not grant more without review.**

Phases 1–5 need:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "ObjectAccessUnderAppPrefix",
      "Effect": "Allow",
      "Action": [
        "s3:PutObject",
        "s3:GetObject",
        "s3:DeleteObject",
        "s3:AbortMultipartUpload",
        "s3:ListMultipartUploadParts"
      ],
      "Resource": "arn:aws:s3:::<BUCKET>/users/*"
    },
    {
      "Sid": "BucketListingForAccurate404s",
      "Effect": "Allow",
      "Action": "s3:ListBucket",
      "Resource": "arn:aws:s3:::<BUCKET>"
    },
    {
      "Sid": "MetadataTable",
      "Effect": "Allow",
      "Action": [
        "dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem",
        "dynamodb:Query", "dynamodb:ConditionCheckItem"
      ],
      "Resource": [
        "arn:aws:dynamodb:<REGION>:<ACCOUNT_ID>:table/PersonalDrive-<env>",
        "arn:aws:dynamodb:<REGION>:<ACCOUNT_ID>:table/PersonalDrive-<env>/index/*"
      ]
    }
  ]
}
```

Notes:

- With `S3_KEY_PREFIX=dev/` locally, use `arn:aws:s3:::<BUCKET>/dev/users/*` for the dev identity. Better still, use a **separate dev bucket** and keep production media out of reach of dev credentials.
- `s3:ListBucket` must be **unconditioned**: without it (or with an `s3:prefix` condition, which HeadObject requests don't carry), S3 answers HeadObject on a missing key with 403 instead of 404, and the app would report "not uploaded yet" as a 500. *(Corrected in Phase 6; an earlier version of this doc suggested a prefix condition.)*
- The production role policy is in [infrastructure/iam/backend-runtime-policy.json](../infrastructure/iam/backend-runtime-policy.json) (docs/DEPLOYMENT.md).
- **Deliberately excluded:** `s3:DeleteObjectVersion`, `s3:PutBucket*`, `s3:PutObjectAcl`, `s3:GetBucket*`, `dynamodb:Scan`, `dynamodb:DeleteTable`, all IAM actions. Permanently purging old versions is a separate, explicitly approved admin action (see §6).
- No Cognito IAM permissions are needed: token exchange and JWKS use public HTTPS endpoints.

## 6. Versioning and backup (recommended)

- **Versioning ON:** a `DeleteObject` without a version id only adds a *delete marker*. Earlier versions remain and keep costing storage, and the data is recoverable. Without `s3:DeleteObjectVersion`, the app cannot destroy versions. The UI will therefore say "Deleted from your drive (recoverable by the account owner until old versions are purged)" and **not** "permanently destroyed".
- **True destruction** requires deleting each specific version id, either through an approved admin process or a lifecycle `NoncurrentVersionExpiration` rule that you choose to enable. Example (optional; **not applied**; weigh it against accidental-deletion recovery):

```json
{
  "Rules": [{
    "ID": "expire-old-versions-30d",
    "Status": "Enabled",
    "Filter": { "Prefix": "" },
    "NoncurrentVersionExpiration": { "NoncurrentDays": 30 },
    "AbortIncompleteMultipartUpload": { "DaysAfterInitiation": 7 }
  }]
}
```
- **Backup:** keep a second copy of irreplaceable media, e.g. S3 Replication to a bucket in another region or account (paid; needs approval), or periodic offline export.

## 7. Phase 2: deploy Cognito + DynamoDB (manual; you run this)

The backend IAM user deliberately **cannot** create these resources. Deploy with an admin identity.

**What the template creates** (`infrastructure/cloudformation/personal-drive.yaml`; passes `cfn-lint` 1.61):

| Resource | Key settings |
|---|---|
| Cognito user pool `personal-drive-<env>` | **Admin-created users only (no public sign-up)**; email sign-in; **MFA required (TOTP)**; 14-char complex passwords; recovery by verified email; deletion protection; Essentials tier |
| Managed login domain + branding | `https://<prefix>.auth.<region>.amazoncognito.com` (managed login v2, Cognito default styling) |
| App client `personal-drive-web-<env>` | Confidential (client secret); **authorization code flow only**; scopes `openid email`; callback `APP_ORIGIN/api/v1/auth/callback`; sign-out `APP_ORIGIN/signed-out`; user-existence errors suppressed; 15-min ID/access tokens |
| DynamoDB `PersonalDrive-<env>` | On-demand; 8 sparse GSIs; TTL on `ttl`; deletion protection; PITR optional; `Retain` on stack deletion |
| IAM managed policy `PersonalDriveMetadataAccess-<env>` | Get/BatchGet/Put/Update/Delete/ConditionCheck/Query on this table and its indexes only. **No Scan, no table admin, no S3 changes.** Attached to `BackendIamUserName` only if you pass it. |

**Cost:** Cognito Essentials is free up to 10,000 MAU (you are 1). DynamoDB on-demand at personal scale costs cents per month. PITR, if enabled, is about $0.20 per GB-month.

**Deploy (console):** CloudFormation → Create stack → Upload template. Parameters: `EnvName=dev`, `AppOrigin=http://localhost:5173`, `CognitoDomainPrefix=<unique, e.g. pdrive-yourname-dev>` (no "aws", "amazon" or "cognito"), and optionally `BackendIamUserName=personal-drive-backend` to grant the local-dev user table access. Acknowledge IAM capabilities.

**Or CLI (admin profile):**

```bash
aws cloudformation deploy --template-file infrastructure/cloudformation/personal-drive.yaml \
  --stack-name personal-drive-dev --capabilities CAPABILITY_NAMED_IAM \
  --parameter-overrides EnvName=dev AppOrigin=http://localhost:5173 \
      CognitoDomainPrefix=<unique-prefix> BackendIamUserName=personal-drive-backend
```

**Then:**

1. Copy the stack outputs into `backend/.env` (names in §1). Copy the **client secret** from Cognito → App clients. It is never output by the stack.
2. Generate `SESSION_SECRET` with `openssl rand -base64 48`.
3. Create your account: Cognito → Users → Create user. Enter your email, choose "Send an email invitation" (or set a temporary password) and mark the email as verified.
4. Start the backend and frontend, open `http://localhost:5173` and sign in. On first sign-in you set a permanent password and enrol an authenticator app (TOTP).
5. Optional: set `AUTH_ALLOWED_EMAILS=<your email>`.

**Browser note (local dev):** session cookies use the `__Host-` prefix and `Secure`. Chrome, Edge and Firefox accept these on `http://localhost`. Safari may not, so use Chrome or Firefox locally (production is HTTPS).

**Production:** deploy a separate `EnvName=prod` stack with `AppOrigin=https://<your-domain>` and `EnablePointInTimeRecovery=true`. Attach `MetadataPolicyArn` to the EC2 instance role, not to an IAM user.

## 8. Rollback

The user pool and table have deletion protection and `Retain` policies, so deleting the stack leaves them (and your data) in place. To remove them, disable deletion protection manually first. This is a deliberate, destructive admin action.

## 9. Budgets (recommended, free for the first two budgets)

AWS Billing → Budgets → monthly cost budget (e.g. $10) with email alerts at 50%, 80% and 100% actual and 100% forecasted.
