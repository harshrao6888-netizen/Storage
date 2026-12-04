# Infrastructure

Definitions in this folder are **applied manually and only after approval**. The application never provisions or changes AWS resources.

| File | Phase | Purpose |
|---|---|---|
| `cloudformation/personal-drive.yaml` | 2 | Cognito user pool (no sign-up, MFA on), managed login, app client, DynamoDB table, DynamoDB-only IAM policy. See docs/AWS_SETUP.md §7 |
| `s3-cors.json` | 3 | Bucket CORS rule restricted to frontend origins. Apply in S3 → Permissions → CORS (docs/AWS_SETUP.md §3). **Updated in Phase 5** (PUT + checksum header) |
| `s3-lifecycle.json` | 5 | Abort incomplete multipart uploads after 7 days (docs/AWS_SETUP.md §4) |
| `iam/backend-runtime-policy.json`, `iam/ec2-trust-policy.json`, `iam/prod-bucket-policy.json` | 6 | Production IAM role + HTTPS-only bucket policy (docs/DEPLOYMENT.md) |
| `../backend/Dockerfile`, `../frontend/Dockerfile`, `../frontend/nginx/`, `../docker-compose.yml` | 6 | Production containers, Nginx (TLS, CSP), hardened compose |

S3 permissions stay in your existing `PersonalDriveS3AccessPolicy`; the target is documented in docs/AWS_SETUP.md §5.
