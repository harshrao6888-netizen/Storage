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

## Phase 5: Advanced media, PWA ⏳

## Phase 6: Security review and production readiness ⏳
