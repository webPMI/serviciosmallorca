import { initializeApp, getApps, getApp, type FirebaseApp } from "firebase/app";
import { getAuth, GoogleAuthProvider, type Auth } from "firebase/auth";
import { getFirestore, type Firestore } from "firebase/firestore";
import { getAnalytics, isSupported } from "firebase/analytics";
import {
  hasFirebaseAuthConfiguration,
  hasFirebaseCoreConfiguration,
  type FirebaseClientConfig,
} from "./firebaseConfig";

/**
 * Configuración Firebase — SOLO vía variables de entorno públicas (GR-13 / .clinerules).
 * Los valores se inyectan en build desde `.env` (local, gitignored) o desde el entorno de
 * build de Cloudflare. NUNCA hardcodear literales aquí: `npm run audit:security` lo bloquea.
 * Nota: las claves Web de Firebase no son secretas por diseño; la protección real vive en
 * firestore.rules, dominios autorizados y (recomendado) App Check.
 */
const env = (import.meta as any).env || {};
const firebaseConfig: FirebaseClientConfig = {
  apiKey: env.PUBLIC_FIREBASE_API_KEY as string | undefined,
  authDomain: env.PUBLIC_FIREBASE_AUTH_DOMAIN as string | undefined,
  projectId: env.PUBLIC_FIREBASE_PROJECT_ID as string | undefined,
  storageBucket: env.PUBLIC_FIREBASE_STORAGE_BUCKET as string | undefined,
  messagingSenderId: env.PUBLIC_FIREBASE_MESSAGING_SENDER_ID as string | undefined,
  appId: env.PUBLIC_FIREBASE_APP_ID as string | undefined,
  measurementId: env.PUBLIC_FIREBASE_MEASUREMENT_ID as string | undefined,
};

/** True si la configuración mínima está presente (apiKey + projectId + appId). */
export const isFirebaseConfigured = hasFirebaseCoreConfiguration(firebaseConfig);

export const isFirebaseAuthConfigured = hasFirebaseAuthConfiguration(firebaseConfig);

// Initialize Firebase only when configured (evita crash en SSR/tests sin variables de entorno)
export const app: FirebaseApp = isFirebaseConfigured
  ? getApps().length === 0
    ? initializeApp(firebaseConfig)
    : getApp()
  : (null as unknown as FirebaseApp);
export const auth: Auth = isFirebaseConfigured ? getAuth(app) : (null as unknown as Auth);
if (auth && typeof document !== "undefined") {
  auth.languageCode = document.documentElement.lang || "es";
}
export const db: Firestore = isFirebaseConfigured ? getFirestore(app) : (null as unknown as Firestore);
export const googleProvider = new GoogleAuthProvider();

// Safe Analytics initialization (Client-side only)
export let analytics: any = null;
if (isFirebaseConfigured && typeof window !== "undefined") {
  isSupported().then((supported) => {
    if (supported) {
      analytics = getAnalytics(app);
    }
  });
}
