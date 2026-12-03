# Architecture

Personal Drive is a single-owner personal cloud drive. It is a **modular monolith**: one React SPA, one Express API and managed AWS services. It has no microservices.

## System overview

```text
                         ┌──────────────────────────── AWS account ────────────────────────────┐
 Browser (SPA / PWA)     │                                                                     │
 ┌───────────────────┐   │   ┌───────────────────┐  verify JWT (JWKS)  ┌──────────────────────┐ │
 │ React + Vite      │──────▶│ Cognito managed   │◀───────────────────│                      │ │
 │ React Query       │ login │ login (Auth Code  │                    │                      │ │
 │                   │◀──────│ + PKCE, MFA)      │───── code ────────▶│                      │ │
 │ HttpOnly session  │   │   └───────────────────┘                    │  Express API         │ │
 │ cookie (no tokens │   │                                            │  (EC2, Docker,       │ │
 │ in JS)            │──── /api/v1 (same origin via Nginx) ──────────▶│   behind Nginx)      │ │
 │                   │   │                                            │  IAM instance role   │ │
 │                   │   │   ┌───────────────────┐  metadata, quota,  │                      │ │
 │                   │   │   │ DynamoDB          │◀── sessions, audit │                      │ │
 │                   │   │   └───────────────────┘                    │                      │ │
 │                   │   │   ┌───────────────────┐  presign / Head /  │                      │ │
 │                   │──────▶│ S3 (private,      │◀── multipart mgmt ─│                      │ │
 │  direct upload /  │◀──────│ SSE-S3, BPA on)   │                    └──────────┬───────────┘ │
 │  download via     │   │   └───────────────────┘                               │ logs/metrics│
 │  presigned URLs   │   │                                            ┌──────────▼───────────┐ │
 └───────────────────┘   │                                            │ CloudWatch (future)  │ │
                         │                                            └──────────────────────┘ │
                         └─────────────────────────────────────────────────────────────────────┘
```

**Key principle:** file bytes travel directly between the browser and S3. The API only handles metadata and short-lived authorization. Large media never passes through Express or sits in its memory.

## Repository layout

```text
Storage/                      (repo root)
├── frontend/                 React 19 + TS + Vite + Tailwind v4 + shadcn/ui
│   └── src/{components,pages,layouts,features,hooks,services,context,types,utils,lib}
├── backend/                  Node 22+/Express 5 + TS (ESM, native type stripping in dev)
│   ├── src/
│   │   ├── config/           env validation (zod), AWS client factories
│   │   ├── controllers/      HTTP ↔ service translation only
│   │   ├── services/         business logic (uploads, quota, folders, trash)
│   │   ├── repositories/     DynamoDB access (Phase 2+)
│   │   ├── routes/           /api/v1 routers
│   │   ├── middlewares/      security headers, CORS, rate limit, auth, CSRF, errors
│   │   ├── validators/       zod request schemas
│   │   ├── types/ utils/     shared types, logger, errors, S3 key builder
│   │   ├── scripts/          operational CLIs (e.g. read-only S3 check)
│   │   ├── app.ts            app factory (DI: config, logger, router)
│   │   └── server.ts         process entry: listen, timeouts, graceful shutdown
│   └── tests/{unit,integration}
├── infrastructure/           DynamoDB table definitions, IAM policy JSON, S3 CORS/lifecycle JSON (to apply manually)
├── docs/
└── docker-compose.yml        (Phase 6)
```

**Layering rule:** controllers → services → repositories / AWS adapters. Controllers never call the AWS SDK directly. Services never read `req`. Every repository method takes the authenticated `userId` as a required argument and builds the partition key from it, so a request cannot address another user's data (see DATABASE_DESIGN.md).

## Request pipeline (backend)

```text
request → pino-http (server-generated request id; logs method + path only)
        → helmet (deny-all CSP for JSON API, nosniff, frame deny, no-referrer, HSTS in prod)
        → CORS allowlist (exact origins, credentials, never "*")
        → /api/v1: Cache-Control no-store → rate limit → request timeout → JSON body (32 KB, strict)
        → [Phase 2] session auth → CSRF (state-changing) → route
        → 404 → central error handler (safe envelope, no stack traces)
```

Response envelopes:

```jsonc
// success
{ "data": { ... }, "meta": { "nextCursor": "opaque" } }
// error
{ "error": { "code": "NOT_FOUND", "message": "Resource not found", "requestId": "uuid", "details": [...] } }
```

## Authentication (Phase 2): BFF session pattern

1. `GET /api/v1/auth/login`: the backend creates `state`, `nonce` and a PKCE `code_verifier`, stores them in a short-lived signed HttpOnly cookie, and redirects to Cognito managed login.
2. Cognito authenticates the user (password + TOTP MFA; self-sign-up disabled) and redirects to `/api/v1/auth/callback?code&state`.
3. The backend checks `state`, exchanges the code (with PKCE verifier and client secret) at the token endpoint, and verifies the ID token with `aws-jwt-verify`: signature via JWKS, `iss`, `aud` = client id, `token_use = id`, `exp` and `nonce`.
4. The backend creates a server-side session (random 256-bit id; **only its SHA-256 hash** is stored in DynamoDB with userId = Cognito `sub`, idle and absolute expiry, and a CSRF secret). It sets the cookie `__Host-pd_sid` with HttpOnly, Secure and SameSite=Lax, Path=/.
5. Raw Cognito tokens are not stored in the database or exposed to JavaScript. They are discarded after verification, so session lifetime is bounded by our own session TTL.
6. Logout deletes the session row, clears the cookie, redirects to Cognito `/logout`, and the SPA clears React Query cache and revokes object URLs.

CSRF protection has three layers: SameSite=Lax, a per-session CSRF token returned by `GET /auth/session` and required in the `X-CSRF-Token` header on POST/PATCH/DELETE, and a strict `Origin` check against the allowlist.

## Upload flow (Phase 3 single-part, Phase 5 multipart)

```text
SPA                         API                                   DynamoDB                 S3
 │ POST /uploads/initiate    │                                       │                       │
 │ {name,size,mime,sha256}──▶│ validate (auth, ext+mime allowlist,   │                       │
 │                           │ size ≤ max, name sanitize)            │                       │
 │                           │ TransactWrite: reserve quota (cond.)  │                       │
 │                           │  + File(PENDING) + UploadSession ────▶│                       │
 │                           │ presigned POST (exact key, exact      │                       │
 │◀── {uploadId, post} ──────│ content-length-range, Content-Type,   │                       │
 │                           │ SSE AES256, checksum, 10 min expiry)  │                       │
 │ POST form ─────────────────────────────────────────────────────────────────────────────▶ │
 │ POST /uploads/:id/complete▶ HeadObject(ChecksumMode) ──────────────────────────────────▶ │
 │                           │ size == declared, checksum match,     │                       │
 │                           │ GET Range 0-4095 → magic-byte check   │                       │
 │                           │ TransactWrite (idempotent, conditional│                       │
 │                           │ on status=PENDING): File→AVAILABLE,   │                       │
 │                           │ reserved→used, session→COMPLETED ────▶│                       │
 │◀── {file} ────────────────│                                       │                       │
```

Files ≥ 100 MB (configurable) use multipart uploads. The API creates the multipart upload, presigns each `UploadPart` URL on demand with a signed `Content-Length`, caps the part count, completes the upload with the server-tracked part list and verifies it with `HeadObject`. Abandoned sessions are aborted by API calls, by lazy cleanup and by an S3 lifecycle rule.

## Preview and download

`GET /files/:id/preview|download|thumbnail` verifies ownership and then responds with **302 to a presigned GET URL**. The URL expires in 5 minutes (up to 60 minutes for video, so range requests during playback keep working). Response headers override `Content-Type` to the validated MIME type and set `Content-Disposition` (`attachment` for anything not on the inline-safe list) and `Cache-Control: private, no-store`. The redirect keeps presigned URLs out of JS state, the DB and browser storage. Media is served from the S3 origin, never the app origin, so uploaded content can never execute as same-origin script.

## Thumbnails (Phase 5)

The browser generates thumbnails: a canvas or `<video>` frame is drawn and re-encoded to WebP, which drops EXIF/GPS. Each thumbnail is uploaded with its own presigned POST (≤ 512 KB, `image/webp` only) and its magic bytes are verified on completion. Without a thumbnail the UI shows a placeholder. An optional Lambda-based pipeline is described for later; it needs approval because it adds cost.

## Decisions and trade-offs

| Decision | Why | Trade-off |
|---|---|---|
| BFF session cookie instead of tokens in the browser | XSS cannot exfiltrate tokens; immediate server-side revocation | Server-side session table; CSRF defence required |
| Single DynamoDB table, on-demand | One resource to provision; transactions across entities; pay-per-request at personal scale | Key design is less obvious (documented in DATABASE_DESIGN.md) |
| Presigned POST for < 100 MB | Policy enforces exact size, key, content-type and SSE | Client must compute SHA-256 before upload |
| 302 redirect for media | `<img>`/`<video>` work natively; URLs never persisted | One extra round trip per media item |
| Browser-side thumbnails | No server image libraries (attack surface, CPU); no third parties | HEIC/unsupported codecs get placeholders |
| No full-text search engine | OpenSearch is a paid service | Name search uses prefix match plus a bounded, per-user filtered query |
| In-memory rate limiter | Single instance | Needs a shared store if scaled horizontally |
| Node native TS type-stripping in dev (`node --watch src/server.ts`) | Removes tsx/nodemon/dotenv dependencies | Requires Node ≥ 22.18 and erasable-only TS syntax |
