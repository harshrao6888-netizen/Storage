# Database Design (DynamoDB)

**Status:** implemented in Phase 2: key builders, sparse-index derivation and owner-scoped repositories (sessions, profiles, audit, file/folder reads). Mutations land in Phases 3–4. The table definition is in `infrastructure/cloudformation/personal-drive.yaml`. **The table has not been created yet; you deploy it.**

## Choice: single table, on-demand capacity

- **Table:** `PersonalDrive-{env}` (e.g. `PersonalDrive-dev`, `PersonalDrive-prod`)
- **Billing:** PAY_PER_REQUEST (no idle cost at personal scale)
- **Keys:** `PK` (S), `SK` (S)
- **TTL attribute:** `ttl` (epoch seconds), used for sessions, expired upload sessions and old audit events
- **Point-in-time recovery:** recommended ON for prod (small extra cost; approve separately)
- **Encryption:** AWS-owned key (default, free)

### Ownership by construction

Every user-owned item lives under partition `PK = USER#{userId}`, where `userId` is the Cognito `sub` from the verified session. Repository methods take `userId` as a required parameter and never accept a key from the request. A guessed `fileId` that belongs to someone else therefore resolves to a key that does not exist and returns 404. Cross-user access cannot happen through the API.

## Items

| Entity | PK | SK | Notes |
|---|---|---|---|
| User profile and quota | `USER#{userId}` | `PROFILE` | `email`, `storageLimitBytes`, `storageUsedBytes`, `storageReservedBytes`, `allocatedBytes` (= used + reserved), per-category byte counters (`photoBytes`, `videoBytes`, `documentBytes`, `otherBytes`, `trashBytes`), `createdAt`, `updatedAt` |
| File | `USER#{userId}` | `FILE#{fileId}` | `fileId`, `folderId` (or `ROOT`), `originalName`, `displayName`, `nameLower`, `mimeType`, `category`, `sizeBytes`, `s3Key`, `s3VersionId?`, `checksum` (sha256 b64), `thumbnailKey?`, `uploadStatus` (PENDING / AVAILABLE / QUARANTINED / FAILED), `isStarred`, `durationSec?`, `width?`, `height?`, `createdAt`, `updatedAt`, `deletedAt?` + GSI attributes |
| Folder | `USER#{userId}` | `FOLDER#{folderId}` | `parentFolderId` (or `ROOT`), `name`, `nameLower`, `createdAt`, `updatedAt`, `deletedAt?` + GSI attributes |
| Upload session | `USER#{userId}` | `UPLOAD#{uploadSessionId}` | `fileId`, `s3Key`, `multipartUploadId?`, `expectedSizeBytes`, `partSizeBytes?`, `uploadedParts` (list of `{n, etag, size}`), `status` (INITIATED / COMPLETED / ABORTED / EXPIRED / FAILED; UPLOADING reserved for multipart), `expiresAt`, `createdAt` |
| Audit event | `USER#{userId}#AUDIT` | `{isoTimestamp}#{eventId}` | `action`, `resourceId`, `result`; `ttl` = +365 days. **No file names or IP addresses.** |
| Session | `SESSION#{sha256(sessionId)}` | `SESSION` | `userId`, `email`, `createdAt`, `lastSeenAt`, `absoluteExpiresAt`, `ttl` (absolute + 1 day). No raw session id, no Cognito tokens. CSRF tokens are derived as HMAC(sessionId) and are not stored. |

Presigned URLs, raw tokens, credentials and media content are never stored.

## Global secondary indexes

All GSIs are **sparse**: an item appears in an index only while it has that index's attributes. Trashing an item removes its browse/category/starred attributes and adds the trash attribute. This keeps routine queries free of filters and scans.

| GSI | PK attr → value | SK attr → value | Access pattern |
|---|---|---|---|
| `GSI1` byParentName | `GSI1PK = USER#{u}#PARENT#{folderId\|ROOT}` | `GSI1SK = {F\|D}#{nameLower}#{id}` | Folder contents sorted by name (folders first), paginated |
| `GSI2` byParentDate | `GSI2PK` = same as GSI1PK | `GSI2SK = {F\|D}#{createdAt}#{id}` | Folder contents sorted by date |
| `GSI3` byParentSize | `GSI3PK` = same as GSI1PK (files only) | `GSI3SK = {zero-padded sizeBytes}#{id}` | Folder files sorted by size |
| `GSI4` byCategory | `GSI4PK = USER#{u}#CAT#{photo\|video\|document\|other}` | `GSI4SK = {createdAt}#{id}` | Photos, Videos and Documents pages; date grouping; date-range filter |
| `GSI5` allByDate | `GSI5PK = USER#{u}#ALL` | `GSI5SK = {updatedAt}#{id}` | Recent files; date filter across the drive |
| `GSI6` byName | `GSI6PK = USER#{u}#NAME` | `GSI6SK = {nameLower}#{id}` | Search: `begins_with` prefix search across the drive |
| `GSI7` starred | `GSI7PK = USER#{u}#STARRED` | `GSI7SK = {updatedAt}#{id}` | Starred view |
| `GSI8` trash | `GSI8PK = USER#{u}#TRASH` (top-level entries) **or** `USER#{u}#TRASHROOT#{folderId}` (items trashed together with that folder) | `GSI8SK = {deletedAt}#{id}` | Trash view; find everything to restore/permanently delete with a folder, without scanning |

Only **AVAILABLE**, non-deleted items have GSI1–7 attributes. PENDING and QUARANTINED files never show up when browsing.

Projection: **ALL**. An `INCLUDE` projection is capped at 100 non-key attributes summed across all GSIs (8 × ~12 would hit the cap), and changing a projection later means rebuilding the index. ALL keeps list queries to a single round trip. The extra index storage is negligible at personal scale: about 50k items × ~1 KB × 8 ≈ 0.4 GB, roughly $0.10/month.

**Search limitation:** DynamoDB has no full-text search. Prefix search uses GSI6. "Contains" search runs a paginated, per-user `Query` on GSI6 with a `FilterExpression` on `nameLower`. This is bounded to one user's partition and is not a table scan, but cost grows with library size. A search engine (OpenSearch) is a paid upgrade and needs approval.

## Consistency: transactions and conditional writes

**Quota reservation (initiate).** DynamoDB conditions cannot do arithmetic, so the profile keeps `allocatedBytes = used + reserved`. The API reads `storageLimitBytes`, then runs:

```text
TransactWriteItems:
  Update PROFILE  SET allocatedBytes += :n, storageReservedBytes += :n
                  CONDITION storageLimitBytes = :limit AND allocatedBytes <= :limitMinusN
  Put FILE#id     (status PENDING)            CONDITION attribute_not_exists(PK)
  Put UPLOAD#id   (status INITIATED, ttl)     CONDITION attribute_not_exists(PK)
```

Two concurrent uploads cannot both pass. Unique UUID keys plus `attribute_not_exists` prevent overwrites.

**Completion (idempotent).** The S3 object is verified first. Then:

```text
TransactWriteItems:
  Update FILE    SET uploadStatus=AVAILABLE, GSI attrs…   CONDITION uploadStatus = PENDING
  Update PROFILE SET storageReservedBytes -= :n, storageUsedBytes += :actual, allocatedBytes += (:actual - :n), {category}Bytes += :actual
  Update UPLOAD  SET status=COMPLETED                     CONDITION status IN (INITIATED, UPLOADING)
```

On a repeated `complete` the condition fails. The API then reads the file and, if it is already AVAILABLE, returns it with 200.

**Abort, expiry or failed verification** run one transaction: UPLOAD → ABORTED/EXPIRED/FAILED (conditional on INITIATED), the PENDING file record is deleted (conditional on PENDING), and the reservation is returned (conditional on `storageReservedBytes >= n`). Repeating it is a no-op.

**Verified against DynamoDB Local** (`npm run test:dynamo`): with a 1000-byte quota, 10 concurrent 300-byte reservations give exactly 3 successes and allocated = 900. Finalize and release are idempotent and mutually exclusive, and listings never return another user's or pending files. **Folder move** checks for cycles by walking `parentFolderId` up to ROOT (max depth 50) and rejecting the move if the target is the folder itself or one of its descendants. A conditional update on the folder's `updatedAt` guards against concurrent moves.

## Failure recovery between S3 and DynamoDB

| Failure point | State left behind | Recovery |
|---|---|---|
| After reserve, before S3 upload | PENDING file + session, reserved bytes | Session `expiresAt` passes → lazy sweeper (runs on the next initiate or storage call for that user) aborts the multipart upload if any, releases the reservation and marks the file FAILED; S3 lifecycle aborts orphaned multipart uploads |
| S3 upload done, `complete` never called | Object in S3, file PENDING | The sweeper `HeadObject`s expired sessions. If the object is valid, it finalizes the upload; otherwise it deletes the object (own key only) and releases the reservation |
| S3 verify OK, DB transaction fails | Object in S3, file PENDING | `complete` is retryable and idempotent |
| Permanent delete: S3 delete OK, DB delete fails | Metadata without object | File marked `DELETING` before the S3 call; retries finish the DB delete; the reconciliation job lists the user's DELETING items |
| Permanent delete: DB OK, S3 fails | Orphan object | Prevented by ordering: S3 first, then DB |

### Trash cascade (Phase 4)

- **Trash folder X:** mark X (`deletedAt`, `trashRootId = X`) first, then breadth-first over its children via GSI1, marking each `trashRootId = X`. Each file update is a transaction with its counter change (category → trash). Marked items leave the browse indexes, so re-querying from the start always finds the remaining work, and repeating the request resumes an interrupted cascade.
- **Restore X:** restore every item in `TRASHROOT#X` first (trash → category), and X itself **last**. An interrupted restore therefore leaves X in the Trash view, where repeating the action finishes it. X returns to its original parent, or to ROOT if that parent is gone.
- **Permanent delete:** S3 objects first (own keys re-checked), then the metadata item and counters (used and trash decrease) in one transaction. An interrupted delete leaves a retryable trash entry, never an orphaned object.
- Items trashed individually *before* their folder keep their own trash entry and are unaffected by the folder's restore or delete.

A reconciliation script (Phase 6) compares each user's DynamoDB records with `ListObjectsV2` under `users/{userId}/` for the app's own key prefix only. It reports differences and never auto-deletes without confirmation.

## Setup

Deploy `infrastructure/cloudformation/personal-drive.yaml` (see AWS_SETUP.md §7). It creates the table with all GSIs, TTL on `ttl`, deletion protection, and optional PITR.

Records also carry a `version` number for optimistic locking. Phase 3/4 mutations rewrite the item with recomputed index attributes, conditional on the expected `version`, so stale sparse-index entries cannot linger.
