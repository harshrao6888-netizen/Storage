# Development Progress

## Phase 1: Project foundation ✅ (2026-12-02; awaiting review)

- [x] Inspected repository (secrets not read: `.env*` reads are blocked by `.claude/settings.json`)
- [x] Renamed `forntend/` → `frontend/`; initialized git (no commits)
- [x] Root and per-package `.gitignore` (`.env*` excluded, `.env.example` kept); `.dockerignore` for root, backend and frontend
- [x] Backend: TypeScript ESM, zod env validation, Helmet, strict CORS, rate limit, body limit, timeouts, error envelope, pino with redaction, graceful shutdown, localhost bind
- [x] AWS SDK v3 S3 client (default credential chain, timeouts)
- [x] S3 key builder + ownership re-check
- [x] Read-only S3 posture check (`npm run check:s3`): bucket reachable
- [x] Frontend shell: responsive layout, sidebar/drawer, top bar, theme and view toggles, empty-state pages, API client, backend status
- [x] Tests: backend 47 passed, frontend 21 passed
- [x] Documentation set created

**Pending from Phase 1 (user):** verify bucket posture in the console (AWS_SETUP.md §2); confirm `backend/.env.example` contains placeholders only; optionally add `S3_KEY_PREFIX=dev/` to `.env`.

## Phase 2: Authentication and database ✅ code complete (2026-12-02; awaiting your deployment + review)

- [x] Auth config (fail closed, non-enumerable secrets)
- [x] Cognito BFF login: `/auth/login`, `/auth/callback`, `/auth/session`, `/auth/logout` (PKCE, state, nonce, `aws-jwt-verify`)
- [x] Server-side sessions (hashed ids, idle and absolute expiry, rotation, revocation)
- [x] `requireAuth` + CSRF (Origin + HMAC token) middleware; protected router (anonymous → 401 everywhere)
- [x] DynamoDB single-table: key builders, sparse GSI derivation, session/profile/audit stores, owner-scoped file/folder reads
- [x] `GET /storage` (first protected data route)
- [x] Frontend: AuthProvider, RequireAuth, Login and Signed-out pages, CSRF in memory, global 401 handling, logout state wipe, storage widget
- [x] CloudFormation template (Cognito + DynamoDB + DynamoDB-only IAM policy), cfn-lint clean
- [x] Tests: backend 153, frontend 91

**Pending (you):** deploy the stack (AWS_SETUP.md §7), create your Cognito user, fill `.env`, then test a real sign-in with MFA.

## Phase 3: Secure uploads ✅ code complete (2026-12-02; awaiting your S3 CORS change + browser test)

- [x] Type allowlist, signature verification, name sanitization
- [x] `GET /uploads/policy`, `POST /uploads/initiate|:id/complete|:id/abort`, `GET /uploads/:id/status`
- [x] Presigned POST pinned to key, exact size, type, SHA-256 and SSE-S3 (verified against the real bucket)
- [x] Transactional quota reservation, finalize and release (verified on DynamoDB Local, including concurrency)
- [x] Server-side verification before a file becomes visible; reject → delete + release
- [x] Abandoned-upload sweep
- [x] `GET /files` (sort, category, sealed cursors), `GET /files/:id`, `/preview` and `/download` (302 to short-lived URLs)
- [x] Frontend: upload manager (hashing, progress, cancel, retry, concurrency 3), drag and drop, upload panel, file grid/list with sort, filter and load more, preview dialog, download
- [x] Tests: backend 301 + 12 DynamoDB Local + 15 real-bucket checks; frontend 125

**Pending (you):** apply `infrastructure/s3-cors.json` (AWS_SETUP.md §3), then upload a few test photos in the browser.

## Phase 4: Drive functionality ✅ code complete (2026-12-03; awaiting your browser test)

- [x] Folders: create, nested browse with breadcrumbs, rename, move (no cycles, ≤ 50 levels)
- [x] Files: rename (keeps extension), move, star/unstar
- [x] Trash: soft delete with folder cascade, restore (to My Drive if the parent is gone), permanent delete with confirmation and honest versioning report
- [x] Search (substring, files + folders, category filter), recent, starred, upload-date filter
- [x] Storage dashboard with photo/video/document/other/trash breakdown
- [x] Frontend: folder navigation, context menus, keyboard shortcuts, multi-select + bulk actions, move dialog, trash page, search page, storage page
- [x] Tests: backend 309 + 23 DynamoDB Local; frontend 157

**Not changed:** no AWS resources or permissions; the CloudFormation stack needs no update.

## Phase 5: Advanced media, PWA ✅ code complete (2026-12-03; awaiting your CORS update + browser test)

- [x] Multipart uploads up to 20 GiB: 16 MiB parts, per-part SHA-256 + signed length (S3-enforced), 4 parts in parallel, per-part retry, cancel/abort, resume via status, missing-part recovery, verified completion
- [x] Browser thumbnails (WebP, EXIF stripped), verified server-side, private, deleted with the file
- [x] Photo gallery (upload-month groups, lazy thumbnails, full-screen viewer, prev/next/swipe, zoom/pan, star, download, details)
- [x] Video page (thumbnail cards, duration, native player, fullscreen, codec message)
- [x] Mobile: 360px layouts, 40px touch targets, safe areas
- [x] Installable PWA: manifest + icons; service worker caches only static app files (never API, media or S3)
- [x] Tests: backend 318 + 23 DynamoDB Local + 18 real-bucket multipart checks; frontend 214

**Pending (you):** update S3 CORS (`infrastructure/s3-cors.json`, adds PUT + checksum header; **required for files ≥ 100 MB**); optionally add the 7-day abort-incomplete-multipart lifecycle rule (`infrastructure/s3-lifecycle.json`).

## Phase 6: Security review and production readiness ✅ (2026-12-04)

- [x] Independent security audit: 0 critical/high; 1 medium + 5 low + 1 suspected race fixed with regression tests
- [x] IAM review: production role policy derived from actual SDK calls; template trimmed; doc error (ListBucket condition) corrected
- [x] S3 review: HTTPS-only bucket policy, CORS, lifecycle; console checklist
- [x] Production packaging: multi-stage non-root Docker images, Nginx (TLS, HSTS, CSP, security headers), hardened docker-compose
- [x] End-to-end Playwright test of the full journey on the production web image (no CSP violations)
- [x] Dependency audits (incl. dev), full-history secret scan, image inspection
- [x] Deployment guide, monitoring, backup/recovery, open risks documented

**Not done (needs your approval):** any AWS deployment (EC2, prod bucket, prod stack, IAM role, DNS/TLS). See docs/DEPLOYMENT.md.
