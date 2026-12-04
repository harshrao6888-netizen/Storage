/**
 * Shown when a permanent delete succeeded but S3 versioning keeps a
 * noncurrent copy. Never claim the data is destroyed in that case.
 */
export const VERSIONS_RETAINED_MESSAGE =
  'Removed from your drive. Because storage versioning is on, a recoverable copy remains in AWS until the account owner purges old versions.'
