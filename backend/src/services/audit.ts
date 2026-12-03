import type { Request } from 'express';
import type { AuditInput, AuditLog } from '../repositories/auditRepository.ts';

/** Best-effort audit write: a failure is logged but never breaks the user's request. */
export async function recordAudit(audit: AuditLog, req: Request, event: AuditInput): Promise<void> {
  try {
    await audit.record(event);
  } catch (err) {
    req.log?.warn(
      { err: { type: (err as Error)?.name }, action: event.action },
      'audit write failed',
    );
  }
}
