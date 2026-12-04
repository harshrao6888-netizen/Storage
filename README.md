# Personal Drive

A private, single-owner cloud drive for photos, videos and documents, built on Amazon S3. Files upload and download **directly between the browser and S3** through short-lived presigned URLs. The API handles only metadata, authorization and quotas.

> **Status:** All six phases are complete: secure uploads (up to 20 GB), folders, trash, search, gallery, video, installable PWA, security review and production packaging. **Not deployed**: see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). See [docs/DEVELOPMENT_PROGRESS.md](docs/DEVELOPMENT_PROGRESS.md).

## Stack

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, shadcn/ui, React Router, TanStack Query
- **Backend:** Node.js (≥ 22.18), Express 5, TypeScript, AWS SDK v3, zod, Helmet, express-rate-limit, pino
- **AWS:** S3 (existing); DynamoDB, Cognito, EC2 and CloudWatch are planned and need approval

## Local setup

```bash
# Backend (reads backend/.env via node --env-file; never commit .env)
cd backend
npm install
npm run check:s3    # optional: read-only bucket connectivity/posture check
npm run dev         # http://127.0.0.1:5000/api/v1/health

# Frontend (separate terminal; proxies /api to the backend)
cd frontend
npm install
npm run dev         # http://localhost:5173
```

Required backend variables (names only): `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` (local dev only), `AWS_REGION`, `S3_BUCKET_NAME`, `PORT`, plus the Phase 2 auth variables `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID`, `COGNITO_CLIENT_SECRET`, `COGNITO_DOMAIN`, `APP_ORIGIN`, `SESSION_SECRET` and `DYNAMODB_TABLE_NAME`. The API will not start without them. Optional variables and defaults are listed in [docs/AWS_SETUP.md](docs/AWS_SETUP.md#1-environment-variables-backend). **Never** put AWS values in frontend `VITE_*` variables.

## Scripts

| | backend | frontend |
|---|---|---|
| dev | `npm run dev` | `npm run dev` |
| test | `npm test` | `npm test` |
| lint / typecheck | `npm run lint` / `npm run typecheck` | `npm run lint` / `npm run typecheck` |
| build | `npm run build` | `npm run build` |
| format | `npm run format` | `npm run format` |

## Tests

```bash
cd backend  && npm test                 # unit + integration (fakes)
cd backend  && npm run test:dynamo      # repositories on DynamoDB Local (Docker)
cd frontend && npm test                 # components, upload engine, service worker routing
cd frontend && npm run e2e              # full journey in Chrome on the production web image
```

## Production

Docker images (`backend/Dockerfile`, `frontend/Dockerfile`), Nginx with TLS and CSP, and a hardened `docker-compose.yml`. Follow [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md); nothing is deployed automatically.

## Documentation

[Architecture](docs/ARCHITECTURE.md) · [AWS setup](docs/AWS_SETUP.md) · [Database](docs/DATABASE_DESIGN.md) · [API](docs/API_DOCUMENTATION.md) · [Security & threat model](docs/SECURITY.md) · [Privacy](docs/PRIVACY.md) · [Deployment](docs/DEPLOYMENT.md) · [Testing](docs/TESTING.md) · [Cost](docs/COST_OPTIMIZATION.md) · [Progress](docs/DEVELOPMENT_PROGRESS.md)

## Security notes

- SSE-S3 is encryption **at rest**, not end-to-end encryption.
- Files are **not** malware-scanned. A scanning workflow is designed but not integrated.
- Use separate dev and prod buckets/prefixes and IAM identities before storing important data.
