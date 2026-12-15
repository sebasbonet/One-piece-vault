import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut as firebaseSignOut,
  type UserCredential,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const typedFirebaseConfig = firebaseConfig as typeof firebaseConfig & {
  firestoreDatabaseId?: string;
};

export const NAMED_DATABASE_ID =
  typedFirebaseConfig.firestoreDatabaseId ||
  'ai-studio-android-grandlin-5f7abfac-4f7a-41ea-a929-43915deef6c1';

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;

export const GOOGLE_DRIVE_SCOPES = [
  'https://www.googleapis.com/auth/drive',
] as const;

const app = initializeApp(firebaseConfig);

// CRITICAL: Connect to the existing named Firestore database shared with the Android companion app.
export const db = getFirestore(app, NAMED_DATABASE_ID);
export const auth = getAuth(app);

function createGoogleProvider(loginHint?: string | null): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  for (const scope of GOOGLE_DRIVE_SCOPES) {
    provider.addScope(scope);
  }
  const params: Record<string, string> = { prompt: 'select_account' };
  if (loginHint) {
    params.login_hint = loginHint;
  }
  provider.setCustomParameters(params);
  return provider;
}

export const googleProvider = createGoogleProvider();

// Strictly in-memory OAuth access token cache (never stored in localStorage/sessionStorage).
let cachedDriveAccessToken: string | null = null;
const driveTokenListeners = new Set<(token: string | null) => void>();

function setCachedDriveAccessToken(token: string | null): void {
  cachedDriveAccessToken = token;
  for (const listener of driveTokenListeners) {
    listener(cachedDriveAccessToken);
  }
}

onAuthStateChanged(auth, (user) => {
  if (!user && cachedDriveAccessToken !== null) {
    setCachedDriveAccessToken(null);
  }
});

export function getDriveAccessToken(): string | null {
  return cachedDriveAccessToken;
}

export function clearDriveAccessToken(): void {
  setCachedDriveAccessToken(null);
}

export function subscribeDriveTokenChange(
  listener: (token: string | null) => void,
): () => void {
  driveTokenListeners.add(listener);
  return () => {
    driveTokenListeners.delete(listener);
  };
}

function captureAccessTokenFromResult(result: UserCredential | null): string | null {
  if (!result) return null;
  const credential = GoogleAuthProvider.credentialFromResult(result);
  const token = credential?.accessToken ?? null;
  if (token) {
    setCachedDriveAccessToken(token);
  }
  return token;
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

testConnection();

const REDIRECT_FALLBACK_CODES = new Set([
  'auth/popup-blocked',
  'auth/operation-not-supported-in-this-environment',
  'auth/web-storage-unsupported',
]);

export async function signInWithGoogle(
  preferRedirect = false,
): Promise<UserCredential | null> {
  if (preferRedirect) {
    await signInWithRedirect(auth, googleProvider);
    return null;
  }

  try {
    const result = await signInWithPopup(auth, googleProvider);
    captureAccessTokenFromResult(result);
    return result;
  } catch (error: unknown) {
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code)
        : '';

    if (REDIRECT_FALLBACK_CODES.has(code)) {
      await signInWithRedirect(auth, googleProvider);
      return null;
    }
    throw error;
  }
}

/**
 * Acquires a fresh Google Drive OAuth access token in memory using the
 * existing Firebase Auth instance (called from an explicit user click).
 */
export async function connectGoogleDrive(): Promise<string> {
  const provider = createGoogleProvider(auth.currentUser?.email ?? null);
  const result = await signInWithPopup(auth, provider);
  const token = captureAccessTokenFromResult(result);
  if (!token) {
    throw new Error('Google Drive permission was not returned. Please try signing in again.');
  }
  return token;
}

export async function consumeRedirectSignIn(): Promise<UserCredential | null> {
  try {
    const result = await getRedirectResult(auth);
    captureAccessTokenFromResult(result);
    return result;
  } catch (error) {
    console.error('Google redirect sign-in failed:', error);
    throw error;
  }
}

export async function signOutUser(): Promise<void> {
  setCachedDriveAccessToken(null);
  await firebaseSignOut(auth);
}
