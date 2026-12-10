/**
 * tests/unit/dependencyHygiene.test.ts
 *
 * 🧪 HIGIENE DE DEPENDENCIAS MULTIPLATAFORMA (CI / Cloudflare Pages)
 *
 * Regresión del fallo EBADPLATFORM del build de Cloudflare Pages (2026-12-10):
 * `@astrojs/compiler-binding-wasm32-wasi` estaba declarado como devDependency
 * directa y `npm clean-install` en el runner Linux x64 intentaba instalarla
 * (su `cpu` es `wasm32`) → build roto.
 *
 * Regla: los bindings/paquetes específicos de plataforma (wasm32, win32,
 * darwin, linux-*, freebsd, etc.) NUNCA deben declararse en `dependencies`
 * ni `devDependencies`. Deben llegar como transitivos `optionalDependencies`
 * del paquete padre (astro, esbuild, rollup, etc.), que npm omite cuando la
 * plataforma no coincide.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
};

/**
 * Patrones de nombres de paquetes específicos de plataforma.
 * Cubre los triples habituales de npm (@esbuild/*, @rollup/*, @astrojs/*,
 * @swc/*, @napi-rs/*-binding-*, etc.).
 */
const PLATFORM_PKG_PATTERN =
  /(^|\/)(wasm32|wasi|win32|darwin|freebsd|openbsd|sunos|aix|android|ios|macos|linux)-(x64|arm64|ia32|arm|riscv64|ppc64|s390x|loong64|mips64el)/i;

function isPlatformSpecific(name: string): boolean {
  // Scoped o no, el sufijo de plataforma aparece como segmento del nombre
  return PLATFORM_PKG_PATTERN.test(name) || /-binding-(wasm32|win32|darwin|linux|freebsd)-/i.test(name);
}

describe("📦 Dependency Hygiene — bindings de plataforma", () => {
  it("dependencies no contiene paquetes específicos de plataforma", () => {
    const offenders = Object.keys(pkg.dependencies ?? {}).filter(isPlatformSpecific);
    expect(
      offenders,
      `Paquetes de plataforma en 'dependencies' (rompen npm ci en otras plataformas): ${offenders.join(", ")}. ` +
        `Deben omitirse y dejar que el paquete padre los traiga como optionalDependencies.`,
    ).toEqual([]);
  });

  it("devDependencies no contiene paquetes específicos de plataforma", () => {
    const offenders = Object.keys(pkg.devDependencies ?? {}).filter(isPlatformSpecific);
    expect(
      offenders,
      `Paquetes de plataforma en 'devDependencies' (rompen npm ci en CI/Pages): ${offenders.join(", ")}. ` +
        `El caso real: @astrojs/compiler-binding-wasm32-wasi como devDep → EBADPLATFORM en Cloudflare Pages.`,
    ).toEqual([]);
  });

  it("los bindings de plataforma permitidos viven solo como transitivos opcionales", () => {
    // Si algún día hace falta forzar WASI localmente, la vía correcta es la
    // variable de entorno (p. ej. NAPI_RS_FORCE_WASI en astro.config.mjs),
    // nunca una dependencia directa de plataforma.
    const direct = Object.keys({ ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) });
    expect(direct.filter((n) => /compiler-binding|rollup-linux|esbuild-windows/i.test(n))).toEqual([]);
  });
});
