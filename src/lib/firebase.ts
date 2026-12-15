import { initializeApp, getApps, FirebaseApp } from "@firebase/app";
import { getAuth, Auth } from "@firebase/auth";
import { getDatabase, goOffline, Database } from "@firebase/database";

// Client Firebase Web SDK configuration (public web project config for anova-admin-36f48)
const metaEnv = ((import.meta as any).env || {}) as Record<string, string | undefined>;

const DEFAULT_FIREBASE_CONFIG = {
  apiKey: "AIzaSyDMNHz0flHMm0703mOGinnQsfdACs_rYOQ",
  authDomain: "anova-admin-36f48.firebaseapp.com",
  projectId: "anova-admin-36f48",
  storageBucket: "anova-admin-36f48.firebasestorage.app",
  messagingSenderId: "270641892000",
  appId: "1:270641892000:web:9d3bb911c986cff7f157c5",
  measurementId: "G-71RZSNSB13"
};

const resolvedApiKey = (metaEnv.VITE_FIREBASE_API_KEY || "").trim() || DEFAULT_FIREBASE_CONFIG.apiKey;
const resolvedDatabaseUrl = (metaEnv.VITE_FIREBASE_DATABASE_URL || "").trim();

export const isFirebaseAuthConfigured = Boolean(resolvedApiKey);
export const isFirebaseDatabaseConfigured = Boolean(resolvedApiKey && resolvedDatabaseUrl);
// Preserved export name for existing Realtime Database helpers
export const isFirebaseConfigured = isFirebaseDatabaseConfigured;

const firebaseConfig = {
  apiKey: resolvedApiKey,
  authDomain: (metaEnv.VITE_FIREBASE_AUTH_DOMAIN || "").trim() || DEFAULT_FIREBASE_CONFIG.authDomain,
  databaseURL: resolvedDatabaseUrl || "https://local-isolated-app.firebaseio.com",
  projectId: (metaEnv.VITE_FIREBASE_PROJECT_ID || "").trim() || DEFAULT_FIREBASE_CONFIG.projectId,
  storageBucket: (metaEnv.VITE_FIREBASE_STORAGE_BUCKET || "").trim() || DEFAULT_FIREBASE_CONFIG.storageBucket,
  messagingSenderId: (metaEnv.VITE_FIREBASE_MESSAGING_SENDER_ID || "").trim() || DEFAULT_FIREBASE_CONFIG.messagingSenderId,
  appId: (metaEnv.VITE_FIREBASE_APP_ID || "").trim() || DEFAULT_FIREBASE_CONFIG.appId,
  measurementId: (metaEnv.VITE_FIREBASE_MEASUREMENT_ID || "").trim() || DEFAULT_FIREBASE_CONFIG.measurementId
};

export const app: FirebaseApp = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
export const db: Database = getDatabase(app);

// Only initialize Firebase Auth when a real Web API key is provided via VITE_FIREBASE_API_KEY
export const auth: Auth | null = (() => {
  if (!isFirebaseAuthConfigured) return null;
  try {
    return getAuth(app);
  } catch (err) {
    console.warn("[Firebase Auth] Initialization skipped:", err);
    return null;
  }
})();

// Disconnect Realtime Database from network immediately if no valid Database URL / API key is configured
if (!isFirebaseDatabaseConfigured) {
  try {
    goOffline(db);
  } catch (_) {}
}
