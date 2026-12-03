# Privacy

Personal Drive stores private photos, videos and documents. These rules apply to all code.

## Commitments

- **No third parties:** no analytics, tracking, ads, external fonts/CDNs for private pages, external AI or vision APIs, external thumbnail services or image proxies.
- **No facial recognition and no location tracking.** EXIF/GPS is never extracted for features.
- **Thumbnails** are generated in your browser and re-encoded to WebP, which strips EXIF/GPS. Originals are never modified.
- **Logs** never contain file contents, original file names, folder names, emails, presigned URLs, tokens or cookies. The access log records method, path (IDs only), status and duration.
- **Audit events** record the action, resource id, result and time. They contain no names and no IP addresses.
- **No public sharing** exists. Nothing is visible before authentication.
- **Caching:** API responses and media URLs use `Cache-Control: no-store, private`. The PWA service worker (Phase 5) caches only static app assets (JS/CSS/icons) and **never** API responses or media. Presigned URLs are never written to localStorage or IndexedDB. The only values in localStorage are UI preferences (theme, grid/list view).
- **Logout** clears the React Query cache and in-memory state and revokes `blob:` object URLs.
- **Development** uses synthetic test files only and an isolated key prefix or bucket. Personal media is never read for development.

## Encryption: what it does and doesn't protect against

- **In transit:** HTTPS between browser, API and S3 (an HTTPS-only bucket policy is recommended).
- **At rest:** S3 **SSE-S3** encrypts objects on disk with AWS-managed keys. This is **not end-to-end encryption.** AWS (as the service operator) and any IAM identity with `s3:GetObject` on the bucket, including this app's backend role, can read your files. The app does not claim otherwise.
- **Optional future:** client-side end-to-end encryption, where the browser encrypts before upload. It needs a separate design for key derivation, key recovery (losing the key means losing the data), and the loss of server-side thumbnails and search.

## Data you control

- Trash restore is available. Permanent deletion is explicit and confirmed.
- With S3 versioning enabled, "permanent delete" adds a delete marker and earlier versions remain until purged by an admin action (see AWS_SETUP.md §6). The UI says so honestly.
