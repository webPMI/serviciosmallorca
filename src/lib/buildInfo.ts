/**
 * src/lib/buildInfo.ts
 *
 * Metadatos del build desplegado (GR-16): SHA del commit inyectado en tiempo
 * de build por `astro.config.mjs` (`__PLATFORM_COMMIT_SHA__` vía vite.define).
 *
 * Permite al panel admin mostrar versión + commit para detectar al instante
 * si el usuario está viendo el último deploy o una versión cacheada.
 */

declare const __PLATFORM_COMMIT_SHA__: string | undefined;

/**
 * SHA corto (7 chars) del commit compilado, o "dev" en entornos sin build
 * (tests, SSR local sin define).
 */
export const PLATFORM_COMMIT_SHA: string =
  typeof __PLATFORM_COMMIT_SHA__ === "string" && __PLATFORM_COMMIT_SHA__ ? __PLATFORM_COMMIT_SHA__ : "dev";
