/**
 * tests/unit/bumpVersion.test.ts
 *
 * 🧪 PRUEBAS UNITARIAS PARA EL SISTEMA DE AUTO-BUMP DE VERSIÓN (GR-16)
 */

import { describe, it, expect } from "vitest";
import { bumpVersion } from "../../scripts/bump-version";
import { PLATFORM_COMMIT_SHA } from "../../src/lib/buildInfo";
import {
  CURRENT_PLATFORM_VERSION,
  PLATFORM_LAST_BUILD_TIMESTAMP,
  getFormattedBuildTimestamp,
} from "../../src/data/changelog";
import fs from "node:fs";
import path from "node:path";

describe("🏷️ Version Auto-Bumping Engine (GR-16)", () => {
  it("exports bumpVersion function", () => {
    expect(typeof bumpVersion).toBe("function");
  });

  it("package.json and changelog.ts version references exist and are valid semver", () => {
    const pkgPath = path.resolve(process.cwd(), "package.json");
    const changelogPath = path.resolve(process.cwd(), "src/data/changelog.ts");

    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf-8"));
    const changelog = fs.readFileSync(changelogPath, "utf-8");

    expect(pkg.version).toMatch(/^\d+\.\d+\.\d+$/);

    const match = changelog.match(/export\s+const\s+CURRENT_PLATFORM_VERSION\s*=\s*["']([^"']+)["']/);
    expect(match).not.toBeNull();
    if (match) {
      expect(match[1]).toBe(pkg.version);
    }
  });

  it("scripts/ship.ts includes bumpVersion step", () => {
    const shipPath = path.resolve(process.cwd(), "scripts/ship.ts");
    const shipContent = fs.readFileSync(shipPath, "utf-8");

    expect(shipContent).toContain('import { bumpVersion } from "./bump-version.ts";');
    expect(shipContent).toContain("bumpVersion(commitMsg)");
  });

  it("scripts/autosave.ts includes bumpVersion step", () => {
    const autosavePath = path.resolve(process.cwd(), "scripts/autosave.ts");
    const autosaveContent = fs.readFileSync(autosavePath, "utf-8");

    expect(autosaveContent).toContain('import { bumpVersion } from "./bump-version.ts";');
    expect(autosaveContent).toContain("bumpVersion(");
  });

  it("buildInfo expone PLATFORM_COMMIT_SHA como string (dev o SHA corto)", () => {
    expect(typeof PLATFORM_COMMIT_SHA).toBe("string");
    expect(PLATFORM_COMMIT_SHA.length).toBeGreaterThan(0);
    // En tests no hay vite.define → "dev"; en build real → SHA de 7 chars
    expect(PLATFORM_COMMIT_SHA === "dev" || /^[0-9a-f]{7,40}$/i.test(PLATFORM_COMMIT_SHA)).toBe(true);
  });

  it("changelog expone versión, timestamp ISO y formato localizado válidos", () => {
    expect(CURRENT_PLATFORM_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    expect(new Date(PLATFORM_LAST_BUILD_TIMESTAMP).getTime()).not.toBeNaN();
    for (const locale of ["es", "en", "ca", "de"] as const) {
      const label = getFormattedBuildTimestamp(locale);
      expect(label.length).toBeGreaterThan(0);
    }
  });
});
