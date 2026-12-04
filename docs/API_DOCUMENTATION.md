# API Documentation

Base path: `/api/v1`. JSON only. All responses carry `Cache-Control: no-store, private` and `X-Request-Id`.

## Conventions

```jsonc
// Success
{ "data": <payload>, "meta": { "nextCursor": "<opaque>" } }   // meta only on paginated lists
// Error
{ "error": { "code": "VALIDATION_FAILED", "message": "The request is invalid.", "requestId": "<uuid>",
             "details": [{ "path": "sizeBytes", "message": "Too big" }] } }
```

| Status | Code | When |
|---|---|---|
| 400 | `BAD_REQUEST` / `VALIDATION_FAILED` | Malformed JSON or schema violation (submitted values are never echoed) |
| 401 | `UNAUTHENTICATED` | Missing or expired session |
| 403 | `FORBIDDEN` | CSRF / Origin failure |
| 404 | `NOT_FOUND` | Does not exist **or is not yours** (indistinguishable by design) |
| 409 | `CONFLICT` | State conflict (e.g. upload already completed differently, circular move) |
| 413 | `PAYLOAD_TOO_LARGE` | JSON body > 32 KB, or file exceeds the limit or quota |
| 429 | `RATE_LIMITED` | Rate limit exceeded (`RateLimit` headers per draft-8) |
| 500 / 503 | `INTERNAL_ERROR` / `REQUEST_TIMEOUT` | No internal details exposed |

Pagination: `?limit=1..100&cursor=<opaque>`. Cursors are encrypted/HMAC-signed `LastEvaluatedKey` values bound to the user, so they cannot be forged to read another partition.

## Authentication model

- Credential: the `__Host-pd_sid` cookie only (HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age = absolute timeout). Bearer tokens and identity headers are ignored.
- State-changing requests (POST/PATCH/PUT/DELETE) also need `Origin: <APP_ORIGIN>` and `X-CSRF-Token: <csrfToken from /auth/session>`, otherwise **403 FORBIDDEN**.
- Unauthenticated callers get **401** for every non-public path, including unknown ones (no route enumeration).

## Implemented

### `GET /health` (public)

```json
200 { "data": { "status": "ok" } }
```

It reveals no versions, region, bucket or dependency status.

### `GET /auth/login?returnTo=/path` (public, browser navigation; rate limit 30 / 15 min)

`302` to `{COGNITO_DOMAIN}/oauth2/authorize` with `response_type=code`, `scope=openid email`, `state`, `nonce` and `code_challenge` (S256). It also sets `__Host-pd_login`: AES-256-GCM-sealed `{state, nonce, PKCE verifier, returnTo}`, 10-minute, single use. `returnTo` must be a same-origin relative path that does not start with `/api/`; anything else becomes `/`.

### `GET /auth/callback?code&state` (public, Cognito redirect target; rate limited)

Validates `state` against the sealed cookie, exchanges the code (client secret + PKCE verifier), and verifies the ID token (signature/JWKS, `iss`, `aud`, `token_use=id`, `exp`, `nonce`, plus `email_verified` when the allowlist is used). It then destroys any previous session, creates the profile if missing, creates a new session and sets the cookie.

- Success: `302 → {APP_ORIGIN}{returnTo}`
- Failure: `302 → {APP_ORIGIN}/login?error=login_failed`, or `?error=access_denied` (Cognito denial or not on the allowlist). Provider error text is never reflected.

### `GET /auth/session` (session)

```json
200 { "data": { "user": { "email": "owner@example.com" }, "csrfToken": "…", "expiresAt": "2026-12-02T19:00:00.000Z", "idleTimeoutSeconds": 3600 } }
401 { "error": { "code": "UNAUTHENTICATED", … } }   // also clears a stale cookie
```

### `POST /auth/logout` (session + CSRF)

Deletes the server-side session and clears the cookie.

```json
200 { "data": { "logoutUrl": "https://<prefix>.auth.<region>.amazoncognito.com/logout?client_id=…&logout_uri=<APP_ORIGIN>/signed-out" } }
```

The SPA clears private state, then navigates to `logoutUrl` to end the Cognito session.

### `GET /storage` (session)

```json
200 { "data": { "limitBytes": 107374182400, "usedBytes": 0, "reservedBytes": 0, "availableBytes": 107374182400,
                "breakdown": { "photoBytes": 0, "videoBytes": 0, "documentBytes": 0, "otherBytes": 0, "trashBytes": 0 } } }
```

### Uploads (session + CSRF on POST)

**`GET /uploads/policy`** → `{ data: { maxFileSizeBytes: 104857600, allowed: [{ extension, mimeTypes, category }] } }`

**`POST /uploads/initiate`**, a strict body (unknown fields → 400):

```json
{ "fileName": "holiday.jpg", "sizeBytes": 2048, "mimeType": "image/jpeg", "checksumSha256": "<base64 SHA-256>", "folderId": "ROOT" }
```

```json
201 { "data": { "uploadId": "<uuid>", "fileId": "<uuid>", "url": "https://<bucket>.s3.<region>.amazonaws.com/",
                "fields": { "key": "…", "Content-Type": "…", "x-amz-checksum-sha256": "…", "Policy": "…", "X-Amz-Signature": "…" },
                "expiresAt": "…" } }
```

The browser then sends `POST url` as multipart/form-data with all `fields` followed by `file`. The policy pins the exact key, the exact byte count, Content-Type, SHA-256 and SSE-S3; S3 rejects anything else (verified: BadDigest, EntityTooLarge, AccessDenied). Errors: `415 UNSUPPORTED_FILE_TYPE`, `413 FILE_TOO_LARGE` (over 100 MB until multipart lands), `413 QUOTA_EXCEEDED`, `400 VALIDATION_FAILED`.

**`POST /uploads/:id/complete`** `{}` → `200 { data: { file: FileDto } }`. Idempotent. The server checks size, SHA-256, SSE-S3 and the file signature before the file becomes visible.

| Error | Meaning | Client action |
|---|---|---|
| `409 UPLOAD_NOT_RECEIVED` | S3 has no object yet | retry shortly |
| `422 UPLOAD_VERIFICATION_FAILED` | Wrong size, checksum or encryption, or content doesn't match its type. The object is deleted and the space released. | final |
| `409 UPLOAD_EXPIRED` / `UPLOAD_NOT_ACTIVE` | Upload window passed, or upload was aborted/failed | start over |

**`POST /uploads/:id/abort`** `{}` → `200 { data: { status: "ABORTED" } }`. Idempotent; releases the reservation and deletes any uploaded object.

**`GET /uploads/:id/status`** → `{ data: { uploadId, fileId, status, expectedSizeBytes, expiresAt } }`

Another user's upload id always returns **404**.

### Files (session)

**`GET /files?sort=name|date|size&order=asc|desc&category=photo|video|document|other&limit=1..100&cursor=`**
→ `{ data: FileDto[], meta: { nextCursor? } }`. With `category`, only `sort=date` is allowed. Cursors are AES-GCM-sealed and bound to the user and the exact query; a forged, edited or reused cursor → 400.

```ts
FileDto = { id, name, mimeType, category, sizeBytes, createdAt, updatedAt, isStarred, folderId, previewable }
```

No S3 keys, checksums or version ids are ever returned.

**`GET /files/:id`** → `{ data: FileDto }`. 404 if missing, pending, or belonging to someone else.

**`GET /files/:id/preview`** → `302` to a presigned inline URL (images, video, audio, PDF only; otherwise `415 PREVIEW_UNSUPPORTED`). Expiry is 5 minutes, or 30 minutes for video/audio playback.

**`GET /files/:id/download`** → `302` to a presigned attachment URL (5 minutes, `Content-Disposition: attachment; filename*=UTF-8''…`).

Presigned responses carry `Cache-Control: private, no-store`. Redirect responses are `no-store` with `Referrer-Policy: no-referrer`.

### Folders and organisation (session; mutations need CSRF; all bodies strict)

```ts
FolderDto    = { id, name, parentId /* 'ROOT' | uuid */, createdAt, updatedAt }
TrashItemDto = { type: 'file'|'folder', id, name, deletedAt, originalParentId, sizeBytes?, mimeType?, category? }
```

| Method & path | Body / query | Result |
|---|---|---|
| `POST /folders` | `{ name, parentId = 'ROOT' }` | `201 FolderDto` |
| `GET /folders?parentId=` | | `FolderDto[]` (subfolders, by name) |
| `GET /folders/:id` | | `{ folder, breadcrumbs: [{id,name}] }` |
| `GET /folders/:id/contents` (`:id` may be `ROOT`) | `sort=name\|date\|size&order&limit&cursor` | `{ folder \| null, breadcrumbs, folders /* first page only */, files }` + `meta.nextCursor` |
| `PATCH /folders/:id` | `{ name?, parentId? }` | `FolderDto`; **409** if moving into itself or a descendant, or on a concurrent change; 404 for a missing/foreign/trashed target |
| `DELETE /folders/:id` | | `{ trashed: true }`: the folder **and everything inside** go to trash (idempotent; repeating resumes an interrupted cascade) |
| `PATCH /files/:id` | `{ name?, folderId?, isStarred? }` | `FileDto`. Renames keep the original extension (`evil.html` → `evil.html.jpg`) |
| `DELETE /files/:id` | | `{ trashed: true }` (soft delete) |
| `GET /trash` | `limit&cursor` | `TrashItemDto[]`, newest first, top-level entries only |
| `POST /trash/:id/restore` | `{}` | `{ type, restoredTo }`: original folder, or `ROOT` if that folder is gone |
| `DELETE /trash/:id/permanent` | `{ "confirm": true }` (required) | `{ deletedFiles, deletedFolders, versionsRetained }` |
| `GET /search` | `q` (1–100 chars), `category?`, `limit`, `cursor` | Mixed `({type:'file'} & FileDto \| {type:'folder'} & FolderDto)[]`. Case-insensitive substring match; a page may hold fewer than `limit` results while `nextCursor` is present |
| `GET /recent`, `GET /starred` | `limit&cursor` | `FileDto[]` |
| `GET /files` | adds `from`/`to` (YYYY-MM-DD, both required, `sort=date` or `category`) | upload-date filter via index key ranges |

**`versionsRetained: true`** means the bucket is versioned. S3 kept a recoverable earlier version behind a delete marker, which the backend deliberately cannot destroy (no `s3:DeleteObjectVersion`). Clients must not describe this as "permanently destroyed".

Cascade operations are bounded at 20,000 items per request; repeat the request to continue a larger tree.

### Large files: multipart uploads (Phase 5)

`GET /uploads/policy` → `{ maxFileSizeBytes /* 20 GiB */, multipartThresholdBytes /* 100 MiB */, allowed }`.

Files ≥ `multipartThresholdBytes` call `POST /uploads/initiate` **without** `checksumSha256` and receive:

```json
201 { "data": { "uploadId": "…", "fileId": "…", "method": "MULTIPART", "partSizeBytes": 16777216, "partCount": 64, "expiresAt": "…(24 h)" } }
```

Part *n* is bytes `[(n-1)·partSize, min(n·partSize, size))`.

**`POST /uploads/:id/parts/presign`** `{ "parts": [{ "partNumber": 1, "checksumSha256": "<base64 SHA-256 of that part>" }] }` (1–20 per call)
→ `{ data: { parts: [{ partNumber, url, headers: { "x-amz-checksum-sha256": "…" } }], expiresAt } }`

The client `PUT`s each part to its `url` with exactly those headers. The URL signs the checksum header **and the exact Content-Length**, so S3 rejects altered bytes (BadDigest), a missing header (SignatureDoesNotMatch) or a wrong length. This was verified against the real bucket (`npm run check:multipart`).

**`GET /uploads/:id/status`** adds `method`, `partSizeBytes`, `partCount` and `uploadedParts: [{ partNumber, sizeBytes }]`, used to resume.

**`POST /uploads/:id/complete`** lists the parts and requires all 1…N present with exact sizes and SHA-256 checksums, completes the upload, then checks the total size, composite checksum (`…-N`), SSE-S3 and file signature. Missing parts → `409 UPLOAD_NOT_RECEIVED`; wrong sizes or content → `422` (upload aborted, quota released).

**`POST /uploads/:id/abort`** also aborts the S3 multipart upload.

### Thumbnails (Phase 5)

| Method & path | Body | Result |
|---|---|---|
| `POST /files/:id/thumbnail` | `{ sizeBytes ≤ 524288, checksumSha256, width?, height?, durationSec? }` | Presigned POST `{ url, fields }` for `users/{u}/thumbnails/{fileId}.webp` (image/webp, exact size, SHA-256, SSE-S3, 5 min). Photos/videos only (`415` otherwise) |
| `POST /files/:id/thumbnail/complete` | `{}` | `FileDto` with `hasThumbnail: true`. Verifies size, SHA-256, SSE and the WebP signature; otherwise deletes the object → `422` |
| `GET /files/:id/thumbnail` | | `302` to a 5-minute inline URL, or `404` |

`FileDto` gains `hasThumbnail`, `width?`, `height?` and `durationSec?` (measured by the browser; display only).

## Planned

| Phase | Item |
|---|---|
| 6 | Production deployment endpoints are unchanged; security review only |
