import { type App, applicationDefault, cert, getApps, initializeApp, type ServiceAccount } from 'firebase-admin/app';
import { type Auth, type DecodedIdToken, getAuth } from 'firebase-admin/auth';
import { probeVpsAgentReadOnly } from './routes/vpsProxy.ts';

export const EXPECTED_FIREBASE_PROJECT_ID = 'anova-admin-36f48';
export const REQUIRED_SUPER_ADMIN_UID = 'FaEfALYpbKc8pjzBv1hdhiixHb22';
export const REQUIRED_SUPER_ADMIN_EMAIL = 'mdido406@gmail.com';

type CredentialSource =
  | 'service_account_json'
  | 'service_account_base64'
  | 'adc_file'
  | 'adc_default'
  | 'none';

export type SuperAdminAccountIntegrityStatus =
  | 'verified'
  | 'mismatch'
  | 'not_found'
  | 'disabled'
  | 'pending_admin_sdk'
  | 'lookup_error';

export interface SuperAdminAccountIntegrity {
  status: SuperAdminAccountIntegrityStatus;
  expectedEmail: string;
  expectedUid: string;
  uidMatchesExpected: boolean | null;
  emailMatchesExpected: boolean | null;
  disabled: boolean | null;
  checkedAt: string | null;
  error: string | null;
}

let adminApp: App | null = null;
let adminAuth: Auth | null = null;
let initError: string | null = null;
let hasExplicitCredentials = false;
let credentialSource: CredentialSource = 'none';
let serviceAccountValid = false;
let serviceAccountProjectMatches: boolean | null = null;
let cachedIntegrity: { result: SuperAdminAccountIntegrity; expiresAt: number } | null = null;

function sanitizeErrorMessage(err: unknown, fallback: string): string {
  const msg = typeof (err as any)?.message === 'string' ? (err as any).message : '';
  if (!msg) return fallback;
  if (msg.includes('BEGIN PRIVATE KEY') || msg.includes('private_key')) {
    return fallback;
  }
  return msg;
}

function parseServiceAccountFromEnv(): {
  account: ServiceAccount | null;
  source: 'service_account_json' | 'service_account_base64' | 'none';
  envPresent: boolean;
} {
  const rawJson = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
  const rawBase64 = (process.env.FIREBASE_SERVICE_ACCOUNT_BASE64 || '').trim();

  if (!rawJson && !rawBase64) {
    return { account: null, source: 'none', envPresent: false };
  }

  const source: 'service_account_json' | 'service_account_base64' = rawJson
    ? 'service_account_json'
    : 'service_account_base64';

  let jsonText = rawJson;
  if (!jsonText && rawBase64) {
    try {
      jsonText = Buffer.from(rawBase64, 'base64').toString('utf8').trim();
    } catch {
      initError = 'Invalid FIREBASE_SERVICE_ACCOUNT_BASE64 encoding.';
      return { account: null, source, envPresent: true };
    }
  }

  try {
    let parsed: any = JSON.parse(jsonText);
    if (typeof parsed === 'string') {
      parsed = JSON.parse(parsed);
    }

    if (!parsed || typeof parsed !== 'object') {
      initError = 'FIREBASE_SERVICE_ACCOUNT_JSON must be a JSON object.';
      return { account: null, source, envPresent: true };
    }

    if (parsed.type && parsed.type !== 'service_account') {
      initError = 'FIREBASE_SERVICE_ACCOUNT_JSON must have type "service_account".';
      return { account: null, source, envPresent: true };
    }

    if (typeof parsed.private_key === 'string') {
      parsed.private_key = parsed.private_key.replace(/\\n/g, '\n');
    }

    if (!parsed.project_id || !parsed.client_email || !parsed.private_key) {
      initError =
        'Service account JSON is missing required fields (project_id, client_email, private_key).';
      return { account: null, source, envPresent: true };
    }

    return { account: parsed as ServiceAccount, source, envPresent: true };
  } catch {
    initError = 'FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON.';
    return { account: null, source, envPresent: true };
  }
}

export function initFirebaseAdmin(): void {
  if (hasExplicitCredentials && adminAuth) return;

  initError = null;
  serviceAccountValid = false;
  serviceAccountProjectMatches = null;
  cachedIntegrity = null;

  const expectedProjectId =
    (process.env.FIREBASE_PROJECT_ID || '').trim() || EXPECTED_FIREBASE_PROJECT_ID;
  const { account: serviceAccount, source, envPresent } = parseServiceAccountFromEnv();
  const hasAdcPath = Boolean((process.env.GOOGLE_APPLICATION_CREDENTIALS || '').trim());
  const useAdcFlag = (process.env.FIREBASE_ADMIN_USE_ADC || '').trim().toLowerCase() === 'true';

  if (envPresent && !serviceAccount) {
    hasExplicitCredentials = false;
    credentialSource = source;
    serviceAccountValid = false;
    return;
  }

  if (!serviceAccount && !hasAdcPath && !useAdcFlag) {
    hasExplicitCredentials = false;
    credentialSource = 'none';
    initError =
      'Server Firebase Admin credentials are not configured yet (set FIREBASE_SERVICE_ACCOUNT_JSON in Secrets).';
    return;
  }

  if (serviceAccount) {
    const saProjectId = String((serviceAccount as any).project_id || '').trim();
    serviceAccountValid = true;
    serviceAccountProjectMatches = saProjectId === expectedProjectId;

    if (!serviceAccountProjectMatches) {
      hasExplicitCredentials = false;
      credentialSource = source;
      initError = `Service account project_id does not match expected Firebase project (${expectedProjectId}).`;
      console.error(`[Firebase Admin] ${initError}`);
      return;
    }
  }

  try {
    const existing = getApps().find((a) => a.name === 'anova-admin-auth');
    if (existing) {
      adminApp = existing;
    } else if (serviceAccount) {
      adminApp = initializeApp(
        {
          credential: cert(serviceAccount),
          projectId: expectedProjectId,
        },
        'anova-admin-auth'
      );
      credentialSource = source;
    } else {
      adminApp = initializeApp(
        {
          credential: applicationDefault(),
          projectId: expectedProjectId,
        },
        'anova-admin-auth'
      );
      credentialSource = hasAdcPath ? 'adc_file' : 'adc_default';
    }

    adminAuth = getAuth(adminApp);
    hasExplicitCredentials = true;
    initError = null;
    console.log(`[Firebase Admin] Initialized server Auth verification for project: ${expectedProjectId}`);
  } catch (err: unknown) {
    hasExplicitCredentials = false;
    adminApp = null;
    adminAuth = null;
    initError = sanitizeErrorMessage(err, 'Failed to initialize Firebase Admin SDK.');
    console.error('[Firebase Admin] Initialization failed:', initError);
  }
}

export function isFirebaseAdminConfigured(): boolean {
  initFirebaseAdmin();
  return Boolean(hasExplicitCredentials && adminAuth);
}

export function getSuperAdminUidAllowlist(): Set<string> {
  const raw = (process.env.SUPER_ADMIN_UIDS || '').trim() || REQUIRED_SUPER_ADMIN_UID;
  return new Set(
    raw
      .split(',')
      .map((u) => u.trim())
      .filter(Boolean)
  );
}

export function isSuperAdminUid(uid?: string | null): boolean {
  if (!uid || typeof uid !== 'string') return false;
  return getSuperAdminUidAllowlist().has(uid.trim());
}

export function isSuperAdminEmailMatch(uid?: string | null, email?: string | null): boolean {
  if (!uid || uid.trim() !== REQUIRED_SUPER_ADMIN_UID) {
    return true;
  }
  return (email || '').trim().toLowerCase() === REQUIRED_SUPER_ADMIN_EMAIL;
}

export async function verifySuperAdminAccountIntegrity(
  forceRefresh = false
): Promise<SuperAdminAccountIntegrity> {
  initFirebaseAdmin();
  if (!adminAuth || !hasExplicitCredentials) {
    return {
      status: 'pending_admin_sdk',
      expectedEmail: REQUIRED_SUPER_ADMIN_EMAIL,
      expectedUid: REQUIRED_SUPER_ADMIN_UID,
      uidMatchesExpected: null,
      emailMatchesExpected: null,
      disabled: null,
      checkedAt: null,
      error: 'Firebase Admin SDK credentials are required to verify the Super Admin account record.',
    };
  }

  if (!forceRefresh && cachedIntegrity && Date.now() < cachedIntegrity.expiresAt) {
    return cachedIntegrity.result;
  }

  const nowIso = new Date().toISOString();
  try {
    const byUid = await adminAuth.getUser(REQUIRED_SUPER_ADMIN_UID);
    const actualEmail = (byUid.email || '').trim().toLowerCase();
    const emailMatches = actualEmail === REQUIRED_SUPER_ADMIN_EMAIL;
    const isDisabled = Boolean(byUid.disabled);

    const result: SuperAdminAccountIntegrity = {
      status: !emailMatches ? 'mismatch' : isDisabled ? 'disabled' : 'verified',
      expectedEmail: REQUIRED_SUPER_ADMIN_EMAIL,
      expectedUid: REQUIRED_SUPER_ADMIN_UID,
      uidMatchesExpected: byUid.uid === REQUIRED_SUPER_ADMIN_UID,
      emailMatchesExpected: emailMatches,
      disabled: isDisabled,
      checkedAt: nowIso,
      error: !emailMatches
        ? 'Firebase Authentication UID exists, but its email does not match the expected Super Admin email.'
        : isDisabled
        ? 'The expected Super Admin Firebase Authentication account is currently disabled.'
        : null,
    };

    cachedIntegrity = {
      result,
      expiresAt: Date.now() + (result.status === 'verified' ? 5 * 60 * 1000 : 30 * 1000),
    };
    return result;
  } catch (uidErr: any) {
    if (uidErr?.code === 'auth/user-not-found') {
      try {
        const byEmail = await adminAuth.getUserByEmail(REQUIRED_SUPER_ADMIN_EMAIL);
        const result: SuperAdminAccountIntegrity = {
          status: 'mismatch',
          expectedEmail: REQUIRED_SUPER_ADMIN_EMAIL,
          expectedUid: REQUIRED_SUPER_ADMIN_UID,
          uidMatchesExpected: byEmail.uid === REQUIRED_SUPER_ADMIN_UID,
          emailMatchesExpected: true,
          disabled: Boolean(byEmail.disabled),
          checkedAt: nowIso,
          error: 'Super Admin email exists in Firebase Auth under a different UID than expected.',
        };
        cachedIntegrity = { result, expiresAt: Date.now() + 30 * 1000 };
        return result;
      } catch (emailErr: any) {
        const notFound = emailErr?.code === 'auth/user-not-found';
        const result: SuperAdminAccountIntegrity = {
          status: notFound ? 'not_found' : 'lookup_error',
          expectedEmail: REQUIRED_SUPER_ADMIN_EMAIL,
          expectedUid: REQUIRED_SUPER_ADMIN_UID,
          uidMatchesExpected: false,
          emailMatchesExpected: false,
          disabled: null,
          checkedAt: nowIso,
          error: notFound
            ? 'Neither the expected Super Admin UID nor email exists in Firebase Authentication.'
            : sanitizeErrorMessage(emailErr, 'Failed to look up Super Admin account in Firebase Auth.'),
        };
        cachedIntegrity = { result, expiresAt: Date.now() + 30 * 1000 };
        return result;
      }
    }

    const result: SuperAdminAccountIntegrity = {
      status: 'lookup_error',
      expectedEmail: REQUIRED_SUPER_ADMIN_EMAIL,
      expectedUid: REQUIRED_SUPER_ADMIN_UID,
      uidMatchesExpected: null,
      emailMatchesExpected: null,
      disabled: null,
      checkedAt: nowIso,
      error: sanitizeErrorMessage(uidErr, 'Failed to query Firebase Authentication for Super Admin account.'),
    };
    cachedIntegrity = { result, expiresAt: Date.now() + 15 * 1000 };
    return result;
  }
}

export function getFirebaseAdminStatus() {
  initFirebaseAdmin();
  const projectId =
    (process.env.FIREBASE_PROJECT_ID || '').trim() || EXPECTED_FIREBASE_PROJECT_ID;
  const configured = Boolean(hasExplicitCredentials && adminAuth);
  const serviceAccountEnvPresent = Boolean(
    (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim() ||
      (process.env.FIREBASE_SERVICE_ACCOUNT_BASE64 || '').trim()
  );
  const vpsUrl = (process.env.VPS_AGENT_URL || '').trim();
  const vpsSecret = (process.env.VPS_AGENT_SECRET || '').trim();
  const vpsAgentConfigured = Boolean(
    vpsUrl &&
      vpsSecret &&
      (vpsUrl.startsWith('https://') ||
        vpsUrl.startsWith('http://127.0.0.1') ||
        vpsUrl.startsWith('http://localhost'))
  );

  return {
    configured,
    readyForTokenVerification: configured,
    projectId,
    credentialSource,
    serviceAccountEnvPresent,
    serviceAccountValid,
    serviceAccountProjectMatches,
    superAdminAllowlistCount: getSuperAdminUidAllowlist().size,
    requiredSuperAdminUidEnforced: isSuperAdminUid(REQUIRED_SUPER_ADMIN_UID),
    revocationCheckEnabled: true,
    vpsAgentConfigured,
    vpsManagerEnabled: configured && vpsAgentConfigured,
    error: initError,
  };
}

export async function getFirebaseAdminStatusAsync() {
  const base = getFirebaseAdminStatus();
  const [superAdminAccount, vpsProbe] = await Promise.all([
    verifySuperAdminAccountIntegrity(false),
    probeVpsAgentReadOnly(false),
  ]);
  const vpsVerified = Boolean(
    base.configured && vpsProbe.configured && vpsProbe.healthOk && vpsProbe.metricsOk
  );
  return {
    ...base,
    vpsManagerEnabled: vpsVerified,
    vpsProbe: {
      healthOk: vpsProbe.healthOk,
      healthStatus: vpsProbe.healthStatus,
      metricsOk: vpsProbe.metricsOk,
      metricsStatus: vpsProbe.metricsStatus,
      isTemporaryQuickTunnel: vpsProbe.isTemporaryQuickTunnel,
      readOnly: vpsProbe.readOnly,
      checkedAt: vpsProbe.checkedAt,
      error: vpsProbe.error,
    },
    superAdminAccount,
  };
}

export async function verifyFirebaseIdToken(idToken: string): Promise<DecodedIdToken> {
  initFirebaseAdmin();
  if (!adminAuth || !hasExplicitCredentials) {
    const err: any = new Error(initError || 'Firebase Admin SDK credentials are not configured.');
    err.code = 'firebase-admin/unconfigured';
    throw err;
  }

  const expectedProjectId =
    (process.env.FIREBASE_PROJECT_ID || '').trim() || EXPECTED_FIREBASE_PROJECT_ID;

  // Enforce signature, expiration, audience/issuer, and revocation check (checkRevoked = true)
  const decoded = await adminAuth.verifyIdToken(idToken, true);
  if (!decoded || decoded.aud !== expectedProjectId || !decoded.uid) {
    const err: any = new Error('Firebase ID token project or subject mismatch.');
    err.code = 'auth/invalid-id-token';
    throw err;
  }
  return decoded;
}
