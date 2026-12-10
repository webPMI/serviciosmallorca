// @ts-check
process.env.NAPI_RS_FORCE_WASI = process.env.NAPI_RS_FORCE_WASI || "1";
import { defineConfig } from "astro/config";
import cloudflare from "@astrojs/cloudflare";
import { execSync } from "node:child_process";

/**
 * SHA del commit desplegado, visible en el panel admin para detectar
 * despliegues antiguos o caché (GR-16). Prioridad:
 *   1. CF_PAGES_COMMIT_SHA (Cloudflare Pages build env)
 *   2. GITHUB_SHA / COMMIT_SHA (CI genérico)
 *   3. `git rev-parse` en local
 */
function resolveCommitSha() {
  const envSha = process.env.CF_PAGES_COMMIT_SHA || process.env.GITHUB_SHA || process.env.COMMIT_SHA;
  if (envSha) return envSha.slice(0, 7);
  try {
    return execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] })
      .toString()
      .trim();
  } catch {
    return "";
  }
}

// https://astro.build/config
export default defineConfig({
  site: "https://serviciosmallorca.com",
  output: "server",
  adapter: cloudflare({
    imageService: "passthrough",
  }),
  i18n: {
    defaultLocale: "es",
    locales: ["es", "en", "ca", "de"],
    routing: {
      prefixDefaultLocale: true,
    },
  },
  vite: {
    define: {
      __PLATFORM_COMMIT_SHA__: JSON.stringify(resolveCommitSha()),
    },
    optimizeDeps: {
      exclude: ["astro:middleware", "astro_middleware", "virtual:astro*", "astro/assets/services/noop"],
    },
    ssr: {
      external: ["node:async_hooks"],
    },
  },
});
