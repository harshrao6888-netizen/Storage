import type { AuthContext } from '../services/sessionService.ts';

declare global {
  namespace Express {
    interface Request {
      /** Set only by the requireAuth middleware from a verified server-side session. */
      auth?: AuthContext;
    }
  }
}

export {};
