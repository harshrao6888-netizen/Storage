export class S3UploadError extends Error {
  constructor() {
    super('Upload failed')
    this.name = 'S3UploadError'
  }
}

export class UploadCanceledError extends Error {
  constructor() {
    super('Upload canceled')
    this.name = 'UploadCanceledError'
  }
}

function isAllowedUploadUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    if (parsed.protocol === 'https:') return true
    // Plain http only for local development endpoints.
    return (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    )
  } catch {
    return false
  }
}

export interface S3Upload {
  promise: Promise<void>
  abort: () => void
}

/**
 * POST the file to the presigned S3 form endpoint. All presigned fields are
 * appended first (in order) and the file last, as S3 requires. Credentials are
 * never sent and no custom headers are added. The response body (XML) is
 * ignored; callers only learn success or failure.
 */
export function postToS3(
  url: string,
  fields: Record<string, string>,
  file: File,
  onProgress: (fraction: number) => void,
): S3Upload {
  const xhr = new XMLHttpRequest()
  const promise = new Promise<void>((resolve, reject) => {
    if (!isAllowedUploadUrl(url)) {
      reject(new S3UploadError())
      return
    }
    const form = new FormData()
    for (const [key, value] of Object.entries(fields)) form.append(key, value)
    form.append('file', file)

    xhr.open('POST', url)
    xhr.withCredentials = false
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        onProgress(Math.min(event.loaded / event.total, 1))
      }
    }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve()
      else reject(new S3UploadError())
    }
    xhr.onerror = () => reject(new S3UploadError())
    xhr.ontimeout = () => reject(new S3UploadError())
    xhr.onabort = () => reject(new UploadCanceledError())
    xhr.send(form)
  })
  return { promise, abort: () => xhr.abort() }
}
