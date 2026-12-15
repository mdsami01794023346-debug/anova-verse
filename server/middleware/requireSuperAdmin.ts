import type { NextFunction, Request, Response } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import {
  isFirebaseAdminConfigured,
  isSuperAdminEmailMatch,
  isSuperAdminUid,
  verifyFirebaseIdToken,
} from '../firebaseAdmin.ts';

export interface VerifiedSuperAdmin {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  authTime?: number;
}

export interface SuperAdminRequest extends Request {
  superAdmin?: VerifiedSuperAdmin;
}

export interface SuperAdminAuthDeps {
  isConfigured: () => boolean;
  verifyToken: (token: string) => Promise<Pick<DecodedIdToken, 'uid' | 'email' | 'email_verified' | 'auth_time'>>;
  isSuperAdmin: (uid?: string | null) => boolean;
  isSuperAdminEmailMatch?: (uid?: string | null, email?: string | null) => boolean;
}

const JWT_SHAPE_REGEX = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

const DEFAULT_DEPS: SuperAdminAuthDeps = {
  isConfigured: isFirebaseAdminConfigured,
  verifyToken: verifyFirebaseIdToken,
  isSuperAdmin: isSuperAdminUid,
  isSuperAdminEmailMatch: isSuperAdminEmailMatch,
};

/**
 * Factory for server-side Super Admin authorization middleware.
 *
 * Security invariants:
 * - Reads ONLY `Authorization: Bearer <firebaseIdToken>`.
 * - Never trusts `X-Admin-Email`, `X-Admin-Role`, `localStorage`, cookies, or body flags.
 * - Verifies token signature, expiration, project audience, and revocation via Firebase Admin `verifyIdToken(token, true)`.
 * - Enforces explicit UID allowlist via `SUPER_ADMIN_UIDS` (default `FaEfALYpbKc8pjzBv1hdhiixHb22` / `mdido406@gmail.com`).
 */
export function createRequireSuperAdmin(deps: SuperAdminAuthDeps = DEFAULT_DEPS) {
  return async function requireSuperAdminMiddleware(
    req: SuperAdminRequest,
    res: Response,
    next: NextFunction
  ) {
    res.setHeader('Cache-Control', 'no-store');

    const authHeader = req.headers.authorization;
    if (!authHeader || typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        error: 'Authentication required. Missing or malformed Bearer token.',
        code: 'AUTH_REQUIRED',
      });
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token || !JWT_SHAPE_REGEX.test(token)) {
      return res.status(401).json({
        success: false,
        error: 'Invalid Firebase ID token format.',
        code: 'INVALID_TOKEN',
      });
    }

    if (!deps.isConfigured()) {
      return res.status(503).json({
        success: false,
        configured: false,
        error: 'Server Firebase Admin SDK credentials are not configured yet.',
        code: 'FIREBASE_ADMIN_UNCONFIGURED',
      });
    }

    try {
      const decoded = await deps.verifyToken(token);

      if (!decoded || !decoded.uid || !deps.isSuperAdmin(decoded.uid)) {
        return res.status(403).json({
          success: false,
          error: 'Forbidden: Authenticated user is not an authorized Super Admin.',
          code: 'FORBIDDEN_SUPER_ADMIN',
        });
      }

      const emailCheck = deps.isSuperAdminEmailMatch ?? isSuperAdminEmailMatch;
      if (!emailCheck(decoded.uid, typeof decoded.email === 'string' ? decoded.email : null)) {
        return res.status(403).json({
          success: false,
          error: 'Forbidden: Super Admin UID email does not match expected Super Admin account.',
          code: 'FORBIDDEN_SUPER_ADMIN_MISMATCH',
        });
      }

      req.superAdmin = {
        uid: decoded.uid,
        email: typeof decoded.email === 'string' ? decoded.email : null,
        emailVerified: Boolean(decoded.email_verified),
        authTime: decoded.auth_time,
      };

      return next();
    } catch (err: any) {
      const code = err?.code || '';
      if (code === 'firebase-admin/unconfigured') {
        return res.status(503).json({
          success: false,
          configured: false,
          error: err?.message || 'Firebase Admin SDK is not configured on the server.',
          code: 'FIREBASE_ADMIN_UNCONFIGURED',
        });
      }

      const isRevoked = code === 'auth/id-token-revoked';
      const isExpired = code === 'auth/id-token-expired';
      return res.status(401).json({
        success: false,
        error: isRevoked
          ? 'Firebase ID token has been revoked. Please sign in again.'
          : isExpired
          ? 'Firebase ID token has expired. Please refresh your session.'
          : 'Invalid or unverified Firebase ID token.',
        code: isRevoked ? 'TOKEN_REVOKED' : isExpired ? 'TOKEN_EXPIRED' : 'INVALID_TOKEN',
      });
    }
  };
}

export const requireSuperAdmin = createRequireSuperAdmin();
