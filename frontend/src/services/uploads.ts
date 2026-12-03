import { apiFetch } from '@/services/api'
import type {
  AbortUploadResponse,
  CompleteUploadResponse,
  FileDto,
  InitiateUploadRequest,
  InitiateUploadResponse,
  UploadPolicy,
} from '@/types/api'

export function getUploadPolicy(signal?: AbortSignal): Promise<UploadPolicy> {
  return apiFetch<UploadPolicy>('/uploads/policy', { method: 'GET', signal })
}

export function initiateUpload(
  body: InitiateUploadRequest,
  signal?: AbortSignal,
): Promise<InitiateUploadResponse> {
  return apiFetch<InitiateUploadResponse>('/uploads/initiate', {
    method: 'POST',
    body: JSON.stringify(body),
    signal,
  })
}

export async function completeUpload(uploadId: string, signal?: AbortSignal): Promise<FileDto> {
  const { file } = await apiFetch<CompleteUploadResponse>(
    `/uploads/${encodeURIComponent(uploadId)}/complete`,
    { method: 'POST', body: '{}', signal },
  )
  return file
}

/** Best-effort, idempotent. Never reports 401 globally (it may run during teardown). */
export function abortUpload(uploadId: string): Promise<AbortUploadResponse> {
  return apiFetch<AbortUploadResponse>(
    `/uploads/${encodeURIComponent(uploadId)}/abort`,
    { method: 'POST', body: '{}' },
    { notifyUnauthenticated: false },
  )
}
