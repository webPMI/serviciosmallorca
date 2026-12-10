export interface FirebaseClientConfig {
  apiKey?: string;
  authDomain?: string;
  projectId?: string;
  appId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
  measurementId?: string;
}

export function hasFirebaseCoreConfiguration(config: FirebaseClientConfig): boolean {
  return Boolean(config.apiKey && config.projectId && config.appId);
}

export function hasFirebaseAuthConfiguration(config: FirebaseClientConfig): boolean {
  return hasFirebaseCoreConfiguration(config) && Boolean(config.authDomain);
}
