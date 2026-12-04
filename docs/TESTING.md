# Testing

**Rules:** synthetic fixtures only (never personal media). AWS is mocked with `aws-sdk-client-mock` in automated tests. Destructive tests never run against real buckets. Tests never load the real `.env`; `backend/vitest.config.ts` injects synthetic config.

## Commands

```bash
cd backend  && npm test          # Vitest + Supertest
cd backend  && npm run test:dynamo   # needs: docker run -d --rm --name pdrive-ddb-local -p 127.0.0.1:8000:8000 amazon/dynamodb-local -jar DynamoDBLocal.jar -inMemory -sharedDb
cd backend  && npm run check:upload  # real bucket, synthetic file, requires S3_KEY_PREFIX (e.g. dev/)
cd backend  && npm run check:s3  # read-only check against the REAL bucket (manual; HeadBucket + config GETs only)
cd frontend && npm test          # Vitest + Testing Library (jsdom)
cd frontend && npm run build && grep -rE "AKIA|AWS_SECRET|S3_BUCKET|VITE_AWS" dist   # must print nothing
```

## Phase 1 results (2026-12-02)

| Suite | Result |
|---|---|
| backend `npm test` | **5 files, 47 tests passed** |
| backend `typecheck`, `lint`, `build` | clean |
| frontend `npm test` | **4 files, 21 tests passed** |
| frontend `lint`, `typecheck`, `build` | clean (no source maps emitted) |
| `npm audit --omit=dev` (both) | 0 vulnerabilities |
| bundle secret scan | no matches |
| `check:s3` (real bucket) | HeadBucket PASS; 8 config reads DENIED (expected least privilege) |
| manual: API on 127.0.0.1:5000, SPA via Vite proxy, screenshots at 1366px and 360px | OK |

## Phase 2 results (2026-12-02)

| Suite | Result |
|---|---|
| backend `npm test` | **13 files, 153 tests passed** |
| backend `typecheck`, `lint`, `format:check`, `build` | clean |
| frontend `npm test` | **9 files, 91 tests passed** |
| frontend `lint`, `typecheck`, `format:check`, `build` | clean |
| `npm audit --omit=dev` (both) | 0 vulnerabilities |
| `cfn-lint` 1.61 on the CloudFormation template | no findings |
| manual: API with real `.env` but no auth config | refuses to start, lists variable names only |
| manual smoke test (synthetic Cognito values, via Vite proxy) | anonymous → 401; login → 302 PKCE + `__Host-` cookie; forged callback → `/login?error=login_failed`; `/photos` → login page with preserved `returnTo` (desktop + 360px) |
| **not yet tested** | real sign-in against live Cognito/DynamoDB (resources not deployed) |

**Phase 2 test areas.** Real JWT verification (expired, wrong issuer, wrong audience, access-as-id, foreign key, `alg:none`, nonce replay, bad `sub`). State/login-CSRF, malformed callback params, provider error mapping and token endpoint failure. PKCE S256 correctness. Open-redirect cases. Cookie attributes. Session fixation rotation. Idle and absolute expiry. Forged cookies. Logout CSRF (missing token, wrong origin, no origin, another session's token) and revocation. Login rate limit. Every protected route returns 401 anonymously. Identity cannot be supplied via query, header or bearer token. DynamoDB keys stay in the caller's partition, malformed ids skip the DB, and items with a foreign owner are dropped. Secrets are non-enumerable. The Cognito template disables sign-up and requires MFA. Frontend: RequireAuth, LoginPage (including XSS in `?error`), CSRF header on mutations only, no web-storage writes, logout clears state, global 401 handling.

## Phase 3 results (2026-12-02)

| Suite | Result |
|---|---|
| backend `npm test` | **15 files, 301 tests passed** |
| backend `npm run test:dynamo` (DynamoDB Local in Docker; table built from the CloudFormation template) | **12 tests passed**, including 10 concurrent reservations → exactly 3 accepted, counters exact |
| backend `npm run check:upload` (real bucket, synthetic 1 KB file under `dev/`, deleted afterwards) | **15/15 passed**: S3 rejects wrong SHA-256 (BadDigest), wrong size (EntityTooLarge), tampered type and key (AccessDenied); stored object is SSE-S3 with matching checksum; download is attachment + no-store |
| backend `typecheck`, `lint`, `format`, `build`; `npm audit --omit=dev` | clean; 0 vulnerabilities |
| frontend `npm test` | **12 files, 125 tests passed** |
| frontend `lint`, `typecheck`, `format:check`, `build`; audit; bundle secret scan | clean; 0 vulnerabilities; no matches |
| real server with your `.env` | starts; `/uploads/*` and `/files/*` → 401 when anonymous |
| **not yet tested** | browser upload end-to-end with your real sign-in (needs the S3 CORS rule applied) |

**Phase 3 test areas.** Type allowlist and MIME/extension mismatch. Signature checks for every family (genuine vs disguised executable/HTML). Name sanitization (traversal, bidi spoofing, zero-width, control characters, length). Content-Disposition encoding. Initiate validation (size bounds, checksum format, strict body: no userId/key/status injection). Quota and concurrent quota. Presign pinned to a server key. Completion verification: missing → 409; oversize, checksum mismatch, executable-as-jpg, missing SSE → 422 + delete + release. Idempotent complete and abort. Expiry and lost-completion sweep. IDOR on upload and file ids (404). Pending files hidden. Sealed cursors (cross-user, cross-query, tampered → 400). Preview inline vs download attachment, media TTL, no URL in logs. Frontend: pre-validation, SHA-256 + FormData order + no credentials to S3, cancel and retry (including cancel during initiate), complete retry, logout cancels uploads, list/sort/filter/pagination, preview dialog, codec error, XSS-safe names.

## Phase 4 results (2026-12-03)

| Suite | Result |
|---|---|
| backend `npm test` | **15 files, 309 tests passed** (protected-route table now covers every Phase 4 route) |
| backend `npm run test:dynamo` | **2 files, 23 tests passed**. 11 new HTTP tests run the full app on the **real DynamoDB repositories** (DynamoDB Local) with fake S3 |
| backend `typecheck`, `lint`, `format`, `build`; audit | clean; 0 vulnerabilities |
| frontend `npm test` | **17 files, 157 tests passed** |
| frontend `lint`, `typecheck`, `format:check`, `build`; audit; bundle scan | clean; 0 vulnerabilities; no secrets |
| frontend ↔ backend contract | every service call (path, method, body fields) cross-checked against the routes |
| **not yet tested** | the Phase 4 UI in a browser against your real AWS (needs your sign-in) |

**Phase 4 backend test areas.**
- Nested folders, contents and breadcrumbs. Cycle prevention (self, child, grandchild). Moves into missing or foreign folders. Strict bodies.
- Extension-preserving rename, move, star and unstar, recent. Upload-date filter, including invalid dates.
- Folder trash cascade: hidden from files, categories, search and contents; only the root appears in Trash; counters move to trash; idempotent re-trash. Restore of the whole tree with counters returned. Restore to ROOT when the original folder is gone.
- Permanent delete: confirmation required, top-level only, S3 objects removed, counters released, `versionsRetained` reported.
- Substring search across files and folders, with category filter and query validation.
- 12 cross-user IDOR attempts, all 404.

**Phase 4 frontend test areas.** Folder navigation and breadcrumbs. Create, rename, move (cannot pick itself) and star calls with cache invalidation. Friendly 409 messages. Bulk operations with partial failure. Trash restore and permanent delete (confirm body, honest versioning message). Search results and pagination. Storage dashboard text. Uploads into the current folder. Malicious names rendered as text.

## Phase 5 results (2026-12-03)

| Suite | Result |
|---|---|
| backend `npm test` | **16 files, 318 tests passed** (new: multipart planning/flow/validation/tamper/abort/quota, thumbnails) |
| backend `npm run test:dynamo` | **23 tests passed** (permanent delete also removes thumbnails) |
| backend `npm run check:multipart` (real bucket, synthetic ~5 MB, deleted afterwards) | **18/18 passed**: part URLs sign checksum + content-length; S3 rejects missing checksum (SignatureDoesNotMatch) and altered bytes (BadDigest); composite checksum, SSE-S3; abort permitted (no IAM change needed) |
| frontend `npm test` | **21 files, 214 tests passed**, 5 consecutive runs under heavy CPU load |
| frontend lint / typecheck / build / audit / bundle scan | clean; 0 vulnerabilities |
| headless Chrome (built app, mocked API, synthetic data) | no horizontal overflow at 360px on all pages, viewer and player; touch targets ≥ 40px; service worker caches only shell + `/assets/*` (no `/api` entries) |
| **not yet tested** | real browser multipart and thumbnail uploads to S3 (needs the updated CORS rule and your sign-in); real WebP encoding and video frame capture across browsers; iOS/Android fullscreen and install prompts; multi-GB memory behaviour |

**Flaky test fixed:** `RequireAuth.test.tsx` "re-checks the session when the absolute expiry passes" asserted a transient state (the shell) for a session that was already expired, so under CPU load the correct immediate redirect could win the race. It now asserts only the outcome.

## Phase 6 results (2026-12-04)

| Suite | Result |
|---|---|
| backend `npm test` | **322 passed** (+ regression tests for audit findings #1–#4) |
| backend `npm run test:dynamo` | **27 passed** (+ #5, #6, S2; the S2 race test was shown to fail with the fix removed) |
| **E2E** `cd frontend && npm run e2e` | **passed 3/3 runs**: Login → Upload photo → Preview (image decoded) → Rename → Move to folder → Download (byte-identical) → Trash → Restore → Logout (session revoked, 401). Runs on the **production web image** (nginx, real CSP) with the real backend app/repositories (DynamoDB Local), a fake S3 and a fake Cognito (test-only harness, `backend/tests/e2e/harness.ts`). Fails on any CSP violation or page error, and asserts the service-worker cache holds no `/api` or storage responses |
| frontend `npm test` | **214 passed** |
| lint / typecheck / format / build (both) | clean |
| `npm audit` (both, **including dev dependencies**) | 0 vulnerabilities |
| secret scan of the **entire git history** | no keys or secrets (the only matching pattern is a deliberately fake test key) |
| Docker images | API runs as `node` (uid 1000) with read-only app files, no `.env`/keys inside; web runs as uid 101; both start with read-only root FS + all capabilities dropped |
| Nginx TLS mode (self-signed test cert) | HTTP→HTTPS redirect, HTTP/2, HSTS, CSP with `upgrade-insecure-requests`, TLS 1.1 refused |
| `cfn-lint` | clean |

**E2E prerequisites:** Docker (for DynamoDB Local and the web image) and Google Chrome (`channel: 'chrome'`).

## Coverage by area

**Backend unit:** env validation (defaults, required vars, no secret values in config or error messages, wildcard and non-https CORS rejected, key-prefix validation); S3 key generation (UUID uniqueness, traversal and arbitrary-key rejection, ownership re-check); logger redaction (credentials, tokens, presigned URLs, file names); S3 posture check (hardened vs insecure buckets, ARN not leaked, only bucket-level read commands issued).

**Backend integration:** minimal health payload with no infrastructure leakage; security headers; HSTS only in production; client request ids ignored; CORS allowlist (allowed, unknown, never `*`); JSON 404; malformed JSON 400 without echo; 413 body limit; 500 hides internals; AppError passthrough; 429 rate limit; access log excludes query, cookie and authorization.

**Frontend:** nav links and active state, landmarks and skip link, 404 route, theme toggle (`dark` class plus persistence), view-mode toggle, disabled not-yet-available actions, mobile drawer, `apiFetch` envelope parsing and forced `credentials: same-origin` / `cache: no-store`, rejection of absolute URLs, backend online/offline status.

## Planned (later phases)

- **Phase 5:** multipart part-count and size limits, foreign multipart ids rejected, abort releases quota; service worker never caches `/api/` or S3 responses.
