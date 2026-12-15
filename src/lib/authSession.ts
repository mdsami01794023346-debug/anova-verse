import { useEffect, useState } from 'react';
import {
  User,
  browserLocalPersistence,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signOut,
} from '@firebase/auth';
import { auth, isFirebaseAuthConfigured } from './firebase';

export interface ServerSuperAdminStatus {
  checked: boolean;
  loading: boolean;
  authenticated: boolean;
  isSuperAdmin: boolean;
  uid: string | null;
  email: string | null;
  reason: string | null;
  httpStatus?: number;
}

export interface AuthSessionSnapshot {
  firebaseReady: boolean;
  loading: boolean;
  user: User | null;
  uid: string | null;
  email: string | null;
  emailVerified: boolean;
  serverAdmin: ServerSuperAdminStatus;
}

const DEFAULT_SERVER_ADMIN: ServerSuperAdminStatus = {
  checked: false,
  loading: false,
  authenticated: false,
  isSuperAdmin: false,
  uid: null,
  email: null,
  reason: null,
};

let currentSnapshot: AuthSessionSnapshot = {
  firebaseReady: isFirebaseAuthConfigured && Boolean(auth),
  loading: Boolean(isFirebaseAuthConfigured && auth),
  user: null,
  uid: null,
  email: null,
  emailVerified: false,
  serverAdmin: { ...DEFAULT_SERVER_ADMIN },
};

const listeners = new Set<(snap: AuthSessionSnapshot) => void>();
let initialized = false;
let verifyInFlight: Promise<ServerSuperAdminStatus> | null = null;

function emit(next: Partial<AuthSessionSnapshot>) {
  currentSnapshot = { ...currentSnapshot, ...next };
  listeners.forEach((cb) => {
    try {
      cb(currentSnapshot);
    } catch (_) {}
  });
}

export function formatFirebaseAuthError(err: any): string {
  const code = err?.code || '';
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email or password.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists.';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters long.';
    case 'auth/too-many-requests':
      return 'Too many failed attempts. Please wait a moment and try again.';
    case 'auth/user-disabled':
      return 'This account has been disabled.';
    case 'auth/network-request-failed':
      return 'Network error while contacting Firebase Authentication.';
    case 'auth/operation-not-allowed':
      return 'Email/Password sign-in is not enabled in Firebase Console yet.';
    default:
      return err?.message || 'Authentication failed.';
  }
}

export function initFirebaseAuthMonitor(): void {
  if (initialized) return;
  initialized = true;

  if (!isFirebaseAuthConfigured || !auth) {
    emit({
      firebaseReady: false,
      loading: false,
      user: null,
      uid: null,
      email: null,
      emailVerified: false,
      serverAdmin: {
        ...DEFAULT_SERVER_ADMIN,
        checked: true,
        reason: 'Firebase Web API Key (VITE_FIREBASE_API_KEY) is not configured yet.',
      },
    });
    return;
  }

  // Keep Firebase Auth state in IndexedDB via official SDK persistence, NEVER store ID tokens in localStorage
  setPersistence(auth, browserLocalPersistence).catch(() => {});

  onAuthStateChanged(
    auth,
    async (firebaseUser) => {
      if (!firebaseUser) {
        emit({
          firebaseReady: true,
          loading: false,
          user: null,
          uid: null,
          email: null,
          emailVerified: false,
          serverAdmin: {
            ...DEFAULT_SERVER_ADMIN,
            checked: true,
            reason: 'Not signed in with Firebase Authentication.',
          },
        });
        return;
      }

      emit({
        firebaseReady: true,
        loading: false,
        user: firebaseUser,
        uid: firebaseUser.uid,
        email: firebaseUser.email || null,
        emailVerified: Boolean(firebaseUser.emailVerified),
      });

      await verifyServerSuperAdminSession(false, firebaseUser);
    },
    (err) => {
      emit({
        firebaseReady: true,
        loading: false,
        user: null,
        uid: null,
        email: null,
        emailVerified: false,
        serverAdmin: {
          ...DEFAULT_SERVER_ADMIN,
          checked: true,
          reason: formatFirebaseAuthError(err),
        },
      });
    }
  );
}

export async function getFirebaseIdToken(
  forceRefresh = false,
  explicitUser?: User | null
): Promise<string | null> {
  const targetUser = explicitUser ?? auth?.currentUser ?? currentSnapshot.user;
  if (!targetUser) return null;
  try {
    // Retrieved dynamically from Firebase Auth SDK memory/cache — never written to localStorage
    return await targetUser.getIdToken(forceRefresh);
  } catch (err) {
    console.warn('[AuthSession] Failed to retrieve Firebase ID token:', err);
    return null;
  }
}

export async function verifyServerSuperAdminSession(
  forceRefresh = false,
  explicitUser?: User | null
): Promise<ServerSuperAdminStatus> {
  if (verifyInFlight && !forceRefresh) {
    return verifyInFlight;
  }

  const run = async (): Promise<ServerSuperAdminStatus> => {
    const token = await getFirebaseIdToken(forceRefresh, explicitUser);
    if (!token) {
      const nextStatus: ServerSuperAdminStatus = {
        checked: true,
        loading: false,
        authenticated: false,
        isSuperAdmin: false,
        uid: null,
        email: null,
        reason: isFirebaseAuthConfigured
          ? 'Sign in with Firebase Authentication to verify Super Admin access.'
          : 'Firebase Web API Key (VITE_FIREBASE_API_KEY) is not configured yet.',
        httpStatus: 401,
      };
      emit({ serverAdmin: nextStatus });
      return nextStatus;
    }

    emit({
      serverAdmin: {
        ...currentSnapshot.serverAdmin,
        loading: true,
      },
    });

    try {
      const res = await fetch('/api/auth/admin-session', {
        method: 'GET',
        credentials: 'same-origin',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
        },
      });

      const text = await res.text();
      let json: any = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = null;
      }

      if (res.ok && json?.isSuperAdmin === true) {
        const nextStatus: ServerSuperAdminStatus = {
          checked: true,
          loading: false,
          authenticated: true,
          isSuperAdmin: true,
          uid: json.uid || currentSnapshot.uid,
          email: json.email || currentSnapshot.email,
          reason: null,
          httpStatus: res.status,
        };
        emit({ serverAdmin: nextStatus });
        return nextStatus;
      }

      const nextStatus: ServerSuperAdminStatus = {
        checked: true,
        loading: false,
        authenticated: res.status === 403,
        isSuperAdmin: false,
        uid: json?.uid || currentSnapshot.uid,
        email: json?.email || currentSnapshot.email,
        reason:
          json?.error ||
          (res.status === 503
            ? 'Server Firebase Admin credentials are not configured yet.'
            : res.status === 403
            ? 'Authenticated account is not in the server Super Admin UID allowlist.'
            : 'Server could not verify Firebase ID token.'),
        httpStatus: res.status,
      };
      emit({ serverAdmin: nextStatus });
      return nextStatus;
    } catch (err: any) {
      const nextStatus: ServerSuperAdminStatus = {
        checked: true,
        loading: false,
        authenticated: false,
        isSuperAdmin: false,
        uid: currentSnapshot.uid,
        email: currentSnapshot.email,
        reason: err?.message || 'Unable to verify Super Admin session with server.',
      };
      emit({ serverAdmin: nextStatus });
      return nextStatus;
    }
  };

  verifyInFlight = run().finally(() => {
    verifyInFlight = null;
  });

  return verifyInFlight;
}

export async function loginWithFirebaseEmail(
  email: string,
  password: string
): Promise<{ ok: boolean; user?: User; error?: string }> {
  if (!isFirebaseAuthConfigured || !auth) {
    return {
      ok: false,
      error: 'Firebase Web API Key (VITE_FIREBASE_API_KEY) is not configured yet.',
    };
  }
  try {
    const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
    await verifyServerSuperAdminSession(true, cred.user);
    return { ok: true, user: cred.user };
  } catch (err: any) {
    return { ok: false, error: formatFirebaseAuthError(err) };
  }
}

export async function registerWithFirebaseEmail(
  email: string,
  password: string
): Promise<{ ok: boolean; user?: User; error?: string }> {
  if (!isFirebaseAuthConfigured || !auth) {
    return {
      ok: false,
      error: 'Firebase Web API Key (VITE_FIREBASE_API_KEY) is not configured yet.',
    };
  }
  try {
    const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
    await verifyServerSuperAdminSession(true, cred.user);
    return { ok: true, user: cred.user };
  } catch (err: any) {
    return { ok: false, error: formatFirebaseAuthError(err) };
  }
}

export async function sendFirebasePasswordReset(
  email: string
): Promise<{ ok: boolean; error?: string }> {
  if (!isFirebaseAuthConfigured || !auth) {
    return {
      ok: false,
      error: 'Firebase Web API Key (VITE_FIREBASE_API_KEY) is not configured yet.',
    };
  }
  try {
    await sendPasswordResetEmail(auth, email.trim());
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: formatFirebaseAuthError(err) };
  }
}

export async function logoutFirebaseAuth(): Promise<void> {
  if (auth) {
    try {
      await signOut(auth);
    } catch (err) {
      console.warn('[AuthSession] Firebase signOut warning:', err);
    }
  }
  emit({
    user: null,
    uid: null,
    email: null,
    emailVerified: false,
    serverAdmin: {
      ...DEFAULT_SERVER_ADMIN,
      checked: true,
      reason: 'Signed out.',
    },
  });
}

export function getAuthSessionSnapshot(): AuthSessionSnapshot {
  initFirebaseAuthMonitor();
  return currentSnapshot;
}

export function subscribeAuthSession(
  listener: (snap: AuthSessionSnapshot) => void
): () => void {
  initFirebaseAuthMonitor();
  listeners.add(listener);
  listener(currentSnapshot);
  return () => {
    listeners.delete(listener);
  };
}

export function useAuthSession(): AuthSessionSnapshot {
  const [snapshot, setSnapshot] = useState<AuthSessionSnapshot>(() => getAuthSessionSnapshot());

  useEffect(() => {
    return subscribeAuthSession(setSnapshot);
  }, []);

  return snapshot;
}
