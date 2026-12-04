# Security

Security is the top priority for this project. This document covers the threat model, the controls (implemented and planned) and the open risks. Phase status is tracked in DEVELOPMENT_PROGRESS.md.

## Assets

1. Personal photos, videos and documents (S3 originals and thumbnails)
2. File metadata: names, folder structure, timestamps (DynamoDB)
3. AWS credentials and IAM role permissions
4. User sessions and Cognito accounts
5. AWS bill (cost-abuse target)

## Trust boundaries

Browser ↔ Nginx/API (untrusted input) · API ↔ AWS (trusted via IAM) · Browser ↔ S3 (authorized only by presigned URLs) · Cognito ↔ API (signed JWTs).

## Threat model

| # | Threat | Vector | Controls | Phase |
|---|---|---|---|---|
| T1 | **Credential leakage** | Keys in git, Docker images, logs, frontend bundle, error messages | `.env` git- and docker-ignored; config object never holds key values; SDK default provider chain; logger redaction plus `no-console` lint rule; AWS error messages (which contain ARNs) never surfaced; no `VITE_` AWS variables; bundle grep test; IAM role + IMDSv2 in production | 1 ✅ / 6 |
| T2 | **Unauthorized access / IDOR** | Guessing or swapping file and folder IDs; forged userId | userId comes only from the verified session; every DynamoDB key is built as `USER#{sessionUserId}`, so cross-user reads are structurally impossible; "not found" returned for both missing and not-owned items; UUID v4 IDs; no user-supplied S3 keys (`isOwnedKey` re-check before every S3 call) | 1–2 ✅ / 3–4 |
| T3 | **Stolen session** | XSS, network sniffing, cookie theft, CSRF | HttpOnly `__Host-` cookie, Secure, SameSite=Lax; session id hashed at rest; idle (e.g. 1 h) and absolute (12 h) expiry; logout revokes server-side; CSRF token + Origin check; strict CSP on the SPA; TOTP MFA; rate-limited auth endpoints | 2 ✅ |
| T4 | **Malicious uploads** | Executables, HTML/SVG XSS, polyglots, decompression bombs, path traversal in names | Extension and MIME allowlist; magic-byte check after upload (file not AVAILABLE until it passes, otherwise QUARANTINED); SVG/HTML never inline; media served from the S3 origin with forced Content-Type and `attachment` disposition for risky types; names sanitized and length-limited, React escaping only (no `dangerouslySetInnerHTML`); no server-side decoding of media | 3 |
| T5 | **Presigned URL leakage** | URL in logs, history, Referer or a shared screenshot | Short expiry (5–15 min, ≤ 60 for video); URLs never stored or logged (redaction list and URL logging stripped of query); `Referrer-Policy: no-referrer`; generated only after re-checking auth and ownership; POST policies pin exact key and size. **Residual risk:** a leaked URL works until it expires. | 3 |
| T6 | **Accidental or malicious deletion** | UI mistake, compromised session, bug | Soft delete (trash) by default; permanent delete needs explicit confirmation and re-checks ownership; no automatic trash purge; S3 versioning recommended; the backend IAM role is **not** granted `s3:DeleteObjectVersion`; separate backup recommended | 4 |
| T7 | **Cost abuse** | Upload floods, giant files, abandoned multipart uploads, request floods | Quota reservation with a DynamoDB conditional write (prevents concurrent bypass); max file size; max part count; rate limits; lifecycle abort of incomplete multipart uploads; AWS Budgets alerts; pagination everywhere | 1 (rate limit) ✅ / 3–5 |
| T8 | **Injection / SSRF / traversal** | Query objects, DynamoDB expression injection, server-side fetches | Zod validation on every input; `simple` query parser (no nested objects); expression attribute values only; the server never fetches user-supplied URLs; keys built only from UUIDs | 1 ✅ / 2+ |
| T9 | **Enumeration and brute force** | Probing IDs, login brute force | UUIDs; uniform 404s; global and per-route rate limits; Cognito lockout and advanced security (optional, paid) | 1 ✅ / 2 |
| T10 | **Information disclosure** | Health endpoint, stack traces, headers | Minimal health payload; central error handler hides internals; `x-powered-by` off; request ids generated server-side | 1 ✅ |
| T11 | **Supply chain** | Compromised or vulnerable npm packages | Minimal dependency set; lockfiles; `npm audit` review per phase; no blind major upgrades | ongoing |

## Controls implemented in Phase 1

- Env validation (zod) that fails fast. Errors name the variable but never echo its value. Credentials are never copied into config.
- Helmet: deny-all CSP for the API, `frame-ancestors 'none'`, nosniff, `Referrer-Policy: no-referrer`, COOP/CORP same-origin, HSTS in production.
- Strict CORS allowlist: exact origins only, wildcards rejected at startup, https required in production.
- `Cache-Control: no-store, private` on all API responses.
- Rate limit (default 300 req / 15 min / IP); `TRUST_PROXY` hop count is explicit.
- JSON body limit of 32 KB with strict parsing; simple query parser.
- Request timeout middleware plus Node `headersTimeout`, `requestTimeout` and `keepAliveTimeout`.
- Central error handler with a safe envelope (no stack traces or internal messages).
- Structured logging (pino) with redaction. The access log records method, path, status and timing only (no query strings, headers or cookies).
- Server binds to `127.0.0.1` by default.
- S3 client uses the default credential chain with connection and request timeouts.
- S3 key builder: `users/{userId}/originals/{uuid}` with strict validation and ownership re-check.
- Read-only S3 posture check script (prints no bucket name, ARN or account id).
- `.env` excluded from git (root + per-package) and Docker build contexts.

## Controls implemented in Phase 2

- **BFF login:** Cognito managed login, Authorization Code + PKCE (S256), `state` (login-CSRF) and `nonce` (replay), all sealed in a 10-minute single-use AES-256-GCM cookie. Code exchange happens server-side with the client secret. No tokens ever reach the browser, and Cognito tokens are discarded after verification.
- **ID token verification** with `aws-jwt-verify`: RS256 signature via JWKS, `iss` = user pool, `aud` = client id, `token_use = id`, `exp`, plus the nonce and a `sub` format check. Tests use a real verifier against locally signed tokens: expired, wrong issuer, wrong audience, access token, foreign key, `alg:none`, replayed nonce.
- **Sessions:** 256-bit random id in a `__Host-` HttpOnly, Secure, SameSite=Lax cookie. Only SHA-256(id) is stored. Idle (60 min) and absolute (12 h) expiry are enforced in code (TTL is cleanup only). The id rotates on every login (fixation), and logout revokes server-side.
- **CSRF:** exact `Origin` match plus `X-CSRF-Token` = HMAC(HKDF-derived key, sessionId), compared in constant time. SameSite=Lax is a third layer.
- **Authorization:** `requireAuth` is the only source of `userId`. DynamoDB keys are derived from it, so ids in params, query, body or headers can never select another user's partition. Repositories return null for malformed ids and double-check the stored owner.
- **Registration disabled and MFA enforced** in the Cognito template (asserted by tests). Optional verified-email allowlist.
- **Open-redirect protection** on `returnTo` (backend and frontend).
- **Fail closed:** the API refuses to start without complete auth config. Secrets are non-enumerable on the config object (absent from JSON, inspect, spread and logs).
- **Login rate limit:** 30 requests per 15 minutes per IP on `/auth/login` and `/auth/callback`.
- **Frontend:** CSRF token held only in memory. All private routes are behind `RequireAuth` with no bypass. A 401 anywhere clears the query cache, CSRF token and object URLs. Logout only follows an https Cognito URL.

## Controls implemented in Phase 3

- **Direct browser → S3 uploads** through a presigned POST that pins the exact server-generated key, the **exact byte count** (`content-length-range`), Content-Type, **SHA-256** and SSE-S3 (`AES256`), valid for 15 minutes. Verified against the real bucket: S3 rejects a wrong checksum (BadDigest), a wrong size (EntityTooLarge), and a tampered type or key (AccessDenied).
- **Quota reserved before upload** in one conditional DynamoDB transaction (no arithmetic in conditions: `allocated <= limit − n`, limit pinned). Concurrency is proven with DynamoDB Local.
- **Server-side verification before a file becomes visible:** `HeadObject` (size, stored SHA-256, SSE) plus a 4 KB ranged read checking the file signature against the extension. On failure the object is deleted and the reservation released (`422`). Pending files are excluded from every index and return 404.
- **Type allowlist** (photos, videos, documents, audio, zip). Executables, scripts, HTML, SVG and XML are rejected. A MIME type that contradicts the extension is rejected.
- **Display names** are NFC-normalized; control, bidi-override and zero-width characters are removed, slashes replaced, and length capped at 255. They are rendered only as text and never used in keys or logs.
- **Mass-assignment protection:** strict zod schemas reject unknown fields. Client input can never contain userId, keys, status or category.
- **IDOR:** upload and file ids resolve only inside the caller's partition. Stored keys are re-checked with `isOwnedKey` before any S3 call. Foreign ids → 404.
- **Preview/download:** `302` to presigned GET URLs (5 minutes; 30 for media playback) with forced Content-Type, `inline` only for images, video, audio and PDF, `attachment` with a safe RFC 6266 filename otherwise, and `Cache-Control: private, no-store`. Media is served from the S3 origin, so it cannot run script on the app origin.
- **Sealed pagination cursors** (AES-GCM, bound to user + query, 24 h).
- **Idempotent completion and abort;** lazy sweep of abandoned uploads (finalizes lost completions, releases expired reservations).
- **Per-user upload-initiation limit** (1000 / 15 min).

## Controls implemented in Phase 4

- **Ownership on every organisation operation** (rename, move, star, trash, restore, permanent delete, folder contents, search). The partition is derived from the session; foreign, missing and trashed ids all return 404. Verified via HTTP against the real DynamoDB repositories, including 12 cross-user attempts.
- **No circular folders:** a move is rejected if the destination is the folder itself or any of its descendants (ancestor walk, bounded at 50 levels, which also caps nesting depth).
- **Optimistic concurrency:** every write is conditional on the version read, so concurrent edits return 409 instead of silently overwriting.
- **Mass-assignment protection:** strict schemas, so status, keys, owner, size and deletion fields can never be set by clients.
- **Extension-preserving renames:** a rename cannot change how a file is served or downloaded (e.g. into `.html`).
- **Deletion safety:** trash first; permanent delete only with `{ "confirm": true }` and only for top-level trash entries. S3 is deleted before metadata (no orphans). There is no automatic purge.
- **Honest deletion reporting:** with versioning enabled, permanent delete reports `versionsRetained: true`; the UI must not claim destruction (see PRIVACY.md).
- **Bounded search:** substring search runs within the user's own name index (never a table scan) and evaluates at most ~2000 names per request.

## Controls implemented in Phase 5

- **Multipart integrity:** every part URL signs its exact Content-Length and SHA-256 header. S3 rejects altered bytes, a missing checksum or a wrong length (verified on the real bucket). Completion requires all parts 1…N with exact sizes, then checks the composite checksum, SSE-S3 and file signature.
- **Bounded multipart:** at most 20 GiB per file, at most 10,000 parts, part numbers validated, URLs presigned just in time in batches of at most 20 (15-minute expiry), sessions expire after 24 h. The quota is reserved up front, and abort/expiry/failure abort the S3 upload and release the quota. A lifecycle rule is the backstop.
- **Thumbnails:** generated in the browser by canvas re-encoding (EXIF/GPS dropped, nothing sent to third parties). Uploaded with a presigned POST pinned to a fixed per-file key, `image/webp`, exact size ≤ 512 KB, SHA-256 and SSE-S3. Verified (including the WebP signature) before use, served only to the owner via short-lived redirects, and deleted with the file.
- **Browser-reported media metadata** (dimensions, duration) is range-validated and only ever displayed. It's never used for security decisions.

## Phase 6 security review (2026-12-04)

**Method:** an independent read-only audit of the whole codebase, done by a separate reviewer without my conclusions. Every finding was verified and fixed with a regression test. That was followed by an IAM review derived from the actual SDK calls, a full git-history secret scan, dependency audits, image inspection, and an end-to-end browser test against the production web image.

**Result:** no critical or high findings. Access control (IDOR), authentication, sessions, CSRF, injection and XSS held up under independent tracing.

| # | Severity | Finding | Fix (tested) |
|---|---|---|---|
| 1 | Medium | A presigned POST policy can be reused after abort/rejection (unrevocable) → storage outside quota | Single-upload policy lifetime 15 min → **2 min**; sweep re-deletes the key of every released single upload once its window closes (`listCleanupSessions`) |
| 2 | Low | Two outstanding thumbnail policies → unverified bytes could replace a verified thumbnail | At most one thumbnail policy per file at a time (`thumbnailPolicyExpiresAt`), lifetime 2 min; a failed verification also clears the old `thumbnailKey` |
| 3 | Low | `GET /folders/ROOT` → 500 | 404 |
| 4 | Low | Lone UTF-16 surrogate in a name → download 500 | `toWellFormed()` in name sanitization and Content-Disposition |
| 5 | Low | Upload finishing into a concurrently trashed/deleted folder (or a move racing a trash) → orphaned file still using quota | DynamoDB `ConditionCheck` that the destination folder exists and isn't trashed (finalize, file move, folder create); uploads fall back to My Drive |
| 6 | Low | Moving a deep subtree could exceed 50 levels → unreachable folders | Subtree height included in the depth check |
| S2 | Low | Two opposite concurrent folder moves could create a cycle | Moves guard the destination's whole ancestor chain by version in the same transaction. The test was shown to **fail without the fix** and pass with it |
| — | Info | IAM docs suggested a prefix-conditioned `s3:ListBucket`, which breaks HeadObject 404s | Corrected; production policy derived from actual SDK calls |
| — | Info | CSP not shipped | Production Nginx CSP + security headers shipped and verified in a real browser |

Accepted (documented, not fixed):
- Cascades on very large folders run per request up to 20,000 items, are resumable, and only affect the caller's own account.
- `TRUST_PROXY` must match the real proxy hop count, or the per-IP rate limits can be bypassed (compose sets it to 1).
- A cross-site navigation to `/auth/callback?error=…` can cancel an in-progress login (nuisance only).
- Re-POSTing identical verified bytes within the 2-minute window creates duplicate S3 *versions* of the same content. This is bounded; a `NoncurrentVersionExpiration` lifecycle rule (your decision, AWS_SETUP.md §6) removes them.

## Known limitations and open risks

- **Cognito and DynamoDB are not deployed yet.** The complete login has only been tested against a real `aws-jwt-verify` verifier with locally signed tokens and a fake token endpoint, never against live Cognito. Verify a real sign-in after deployment.
- **Cognito session vs app session:** after app logout we also call Cognito `/logout`. If that step is skipped (e.g. the tab is closed), the Cognito SSO cookie (~1 h) could allow a silent re-login on the same browser. MFA protects other devices.
- **The session store is the database:** anyone with DynamoDB write access to the table could forge sessions. Keep table access limited to the backend identity.
- **`SESSION_SECRET` rotation** invalidates CSRF tokens (users must reload) but not sessions.
- **Bucket posture is verified manually only.** The backend IAM identity cannot read bucket configuration (good least privilege), so encryption, Block Public Access, ACL state, versioning, CORS and lifecycle must be confirmed in the console (AWS_SETUP.md, DEPLOYMENT.md).
- **CSP allows `'unsafe-inline'` styles** (runtime-injected UI styles). Scripts are `'self'` only.
- **No reconciliation job yet** for objects without metadata (beyond the per-user sweeps); a scheduled S3-vs-DynamoDB comparison is future work.
- **No WAF / DDoS layer** in front of the single EC2 instance (CloudFront/WAF are paid add-ons).
- **Long-lived access keys** are used for local development. Rotate them if they ever leave this machine, and replace them with an IAM role on EC2.
- The rate limiter is in-memory (single instance only).
- **No malware scanning.** Files are *not* malware-scanned. The signature check only confirms the file *type*; it does not detect malicious content inside a valid file. A quarantine status and scanning hook are planned (see below).
- **Presigned URLs are bearer tokens** until they expire (≤ 15 min upload, ≤ 30 min playback). Anyone who obtains one in that window can use it.
- **With S3 versioning on,** deleting a rejected or aborted object leaves a delete marker and a noncurrent version until lifecycle or an admin purges it.
- **Multipart whole-file hash:** large files are verified per part (S3-enforced SHA-256 per part plus a composite), not by a single whole-file SHA-256, which would require reading the whole file in the browser or server.
- **Thumbnail bytes are not counted towards the quota** (≤ 512 KB each, typically 20–80 KB).
- **Cascades are not atomic.** Trashing, restoring or deleting a large folder is a sequence of per-item transactions. Counters stay consistent per item, and every operation is resumable by repeating it, but a crash mid-way leaves a partially processed tree until the action is repeated.
- **Search cost grows with library size** (substring filter over the user's name index). A dedicated search service would be a paid add-on.

## Future malware-scanning design (not implemented)

Upload → object written under `.../originals/{id}` with status `PENDING_SCAN` → S3 event → scanner (e.g. GuardDuty Malware Protection for S3, or ClamAV on Lambda; paid, needs approval) → tag result → API marks the file AVAILABLE or QUARANTINED. Until a scanner exists, the UI and docs must never claim that files are scanned.

## Pre-deployment security review checklist (Phase 6)

IAM policy diff review · bucket posture verified · `npm audit` triaged · secrets grep of the repo, images and frontend `dist/` · CSP verified in the browser · cookie flags verified · authorization tests for every route · service worker cache audit · IMDSv2 enforced · security groups restricted to 443 (and SSH from your IP or SSM only).
