# Deployment

**Status:** planning only (full implementation in Phase 6). **Do not deploy without approval.**

## Target topology (single EC2 instance)

```text
Internet ──443──▶ EC2 (t4g.small, Amazon Linux 2023, IMDSv2 required)
                  ├── nginx container  (TLS via Let's Encrypt, serves SPA dist/, proxies /api → api:5000,
                  │                     CSP + HSTS + security headers, client_max_body_size 64k)
                  └── api container    (node:22-alpine, non-root, read-only FS, HOST=0.0.0.0 on the
                                        internal Docker network only, TRUST_PROXY=1)
                  Instance profile → IAM role (least-privilege policy from AWS_SETUP.md §5)
```

## Production rules

- **No AWS access keys** in production env files or images. The SDK picks up temporary credentials from the instance role through IMDSv2. Set `HttpTokens=required` and `HttpPutResponseHopLimit=2` (hop limit 2 is needed inside containers).
- Multi-stage Docker builds: the build stage compiles TypeScript and the runtime stage contains `dist/` plus production `node_modules` only, running as a non-root user.
- `.dockerignore` excludes `.env*`, keys, tests and `.git`. This is already in place.
- Security group: inbound 443 (and 80 → redirect) from anywhere. Use SSM Session Manager instead of SSH, or allow SSH only from your IP. No public DB ports exist (DynamoDB is a managed endpoint).
- Health check: `GET /api/v1/health` from Docker and the load balancer.
- Logs: JSON to stdout → Docker `awslogs` driver → CloudWatch Logs with 30-day retention.
- Use separate **prod bucket, table, Cognito app client and IAM role**. Dev credentials must have no access to prod resources.

## CloudWatch monitoring (Phase 6)

Alarms: EC2 status check failed, CPU > 80% for 15 minutes, API 5xx rate, `RATE_LIMITED` spike (metric filter), DynamoDB throttles, S3 `4xxErrors` spike, and the monthly budget.

## Backup and recovery

- S3 versioning plus (optional) cross-region replication.
- DynamoDB PITR (35-day window) plus on-demand backup before migrations.
- Rebuilding the instance only requires the Docker images and the env file, which holds no secrets other than the Cognito client secret and session secret. These should move to SSM Parameter Store SecureString (free tier) in Phase 6.
