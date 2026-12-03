import { CognitoJwtVerifier } from 'aws-jwt-verify';
import type { AuthConfig } from '../config/auth.ts';
import { randomToken, safeEqual, seal, sha256Base64Url, unseal } from '../utils/crypto.ts';
import { isValidUserId } from '../utils/s3Keys.ts';

/**
 * Cognito managed login: OAuth 2.0 Authorization Code flow with PKCE, run entirely by the backend
 * (BFF). The browser never receives Cognito tokens.
 */

export interface IdTokenVerifier {
  /** Must verify signature (JWKS), issuer, audience/client id, token_use=id and expiry. */
  verify(idToken: string): Promise<Record<string, unknown>>;
}

export function createCognitoIdTokenVerifier(config: AuthConfig): IdTokenVerifier {
  const verifier = CognitoJwtVerifier.create({
    userPoolId: config.userPoolId,
    tokenUse: 'id',
    clientId: config.clientId,
  });
  return { verify: async (token) => (await verifier.verify(token)) as Record<string, unknown> };
}

export type LoginFailureReason =
  | 'provider_error'
  | 'access_denied'
  | 'invalid_request'
  | 'invalid_state'
  | 'token_exchange_failed'
  | 'invalid_token'
  | 'not_allowed';

export class LoginError extends Error {
  readonly reason: LoginFailureReason;
  constructor(reason: LoginFailureReason) {
    super(`Login failed: ${reason}`);
    this.name = 'LoginError';
    this.reason = reason;
  }
}

interface LoginState {
  state: string;
  nonce: string;
  verifier: string;
  returnTo: string;
}

export interface VerifiedIdentity {
  userId: string;
  email: string | null;
  returnTo: string;
}

export const LOGIN_STATE_TTL_MS = 10 * 60_000;
const OAUTH_PARAM_PATTERN = /^[A-Za-z0-9._~-]{8,2048}$/;
const TOKEN_TIMEOUT_MS = 10_000;

export class AuthService {
  private readonly config: AuthConfig;
  private readonly verifier: IdTokenVerifier;
  private readonly fetchFn: typeof fetch;

  constructor(config: AuthConfig, verifier: IdTokenVerifier, fetchFn: typeof fetch = fetch) {
    this.config = config;
    this.verifier = verifier;
    this.fetchFn = fetchFn;
  }

  /**
   * Only same-origin relative app paths are accepted as post-login destinations
   * (prevents open redirects). Anything else becomes "/".
   */
  sanitizeReturnTo(value: unknown): string {
    if (typeof value !== 'string' || value.length === 0 || value.length > 512) return '/';
    if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return '/';
    // Reject control characters (including CR/LF header-splitting attempts).
    for (let i = 0; i < value.length; i++) {
      if (value.charCodeAt(i) < 0x20 || value.charCodeAt(i) === 0x7f) return '/';
    }
    try {
      const url = new URL(value, this.config.appOrigin);
      if (url.origin !== this.config.appOrigin) return '/';
      if (url.pathname.startsWith('/api/')) return '/';
      return `${url.pathname}${url.search}${url.hash}`;
    } catch {
      return '/';
    }
  }

  beginLogin(returnTo: unknown): { authorizeUrl: string; stateCookie: string } {
    const loginState: LoginState = {
      state: randomToken(32),
      nonce: randomToken(32),
      verifier: randomToken(48), // 64-char PKCE code_verifier
      returnTo: this.sanitizeReturnTo(returnTo),
    };
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: this.config.clientId,
      redirect_uri: this.config.redirectUri,
      scope: 'openid email',
      state: loginState.state,
      nonce: loginState.nonce,
      code_challenge: sha256Base64Url(loginState.verifier),
      code_challenge_method: 'S256',
    });
    return {
      authorizeUrl: `${this.config.cognitoDomain}/oauth2/authorize?${params.toString()}`,
      stateCookie: seal(this.config.stateKey, loginState, LOGIN_STATE_TTL_MS),
    };
  }

  async completeLogin(
    query: { code?: unknown; state?: unknown; error?: unknown },
    stateCookie: string | undefined,
  ): Promise<VerifiedIdentity> {
    if (query.error !== undefined) {
      throw new LoginError(query.error === 'access_denied' ? 'access_denied' : 'provider_error');
    }
    if (typeof query.code !== 'string' || !OAUTH_PARAM_PATTERN.test(query.code)) {
      throw new LoginError('invalid_request');
    }
    if (typeof query.state !== 'string' || !OAUTH_PARAM_PATTERN.test(query.state)) {
      throw new LoginError('invalid_request');
    }
    const saved = stateCookie ? unseal<LoginState>(this.config.stateKey, stateCookie) : null;
    if (!saved || !safeEqual(saved.state, query.state)) {
      // Missing/expired/tampered state cookie or mismatch: possible login CSRF.
      throw new LoginError('invalid_state');
    }

    const idToken = await this.exchangeCode(query.code, saved.verifier);

    let claims: Record<string, unknown>;
    try {
      claims = await this.verifier.verify(idToken);
    } catch {
      throw new LoginError('invalid_token');
    }
    if (typeof claims.nonce !== 'string' || !safeEqual(claims.nonce, saved.nonce)) {
      throw new LoginError('invalid_token');
    }
    if (!isValidUserId(claims.sub)) throw new LoginError('invalid_token');

    const emailVerified = claims.email_verified === true || claims.email_verified === 'true';
    const email =
      typeof claims.email === 'string' && emailVerified ? claims.email.toLowerCase() : null;
    if (
      this.config.allowedEmails.length > 0 &&
      (!email || !this.config.allowedEmails.includes(email))
    ) {
      throw new LoginError('not_allowed');
    }

    return { userId: claims.sub, email, returnTo: saved.returnTo };
  }

  private async exchangeCode(code: string, codeVerifier: string): Promise<string> {
    const basic = Buffer.from(
      `${encodeURIComponent(this.config.clientId)}:${encodeURIComponent(this.config.clientSecret)}`,
    ).toString('base64');
    let response: Response;
    try {
      response = await this.fetchFn(`${this.config.cognitoDomain}/oauth2/token`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
          Authorization: `Basic ${basic}`,
        },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: this.config.clientId,
          code,
          redirect_uri: this.config.redirectUri,
          code_verifier: codeVerifier,
        }).toString(),
        redirect: 'error',
        signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
      });
    } catch {
      throw new LoginError('token_exchange_failed');
    }
    if (!response.ok) throw new LoginError('token_exchange_failed');
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new LoginError('token_exchange_failed');
    }
    const idToken = (body as { id_token?: unknown })?.id_token;
    if (typeof idToken !== 'string' || idToken.length > 16_384) {
      throw new LoginError('token_exchange_failed');
    }
    // Access/refresh tokens are intentionally discarded; the app relies on its own session.
    return idToken;
  }

  logoutUrl(): string {
    const params = new URLSearchParams({
      client_id: this.config.clientId,
      logout_uri: this.config.logoutRedirectUri,
    });
    return `${this.config.cognitoDomain}/logout?${params.toString()}`;
  }
}
