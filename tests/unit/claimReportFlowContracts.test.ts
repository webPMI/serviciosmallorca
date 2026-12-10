import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const rootDir = path.resolve(__dirname, "../..");

describe("Contratos de UI y flujo de Reclamación, Reportes y Actividad", () => {
  it("service-detail.css define el overlay fijo (.custom-modal-overlay) y stepper para que los modales sean visibles", () => {
    const css = fs.readFileSync(path.join(rootDir, "src/styles/service-detail.css"), "utf-8");
    expect(css).toMatch(/\.custom-modal-overlay\s*\{[^}]*position:\s*fixed/s);
    expect(css).toMatch(/\.custom-modal-overlay\s*\{[^}]*z-index:\s*\d+/s);
    expect(css).toContain(".custom-modal-card");
    expect(css).toContain(".modal-stepper");
  });

  it("ServiceClaimDeleteModals.astro incluye role=dialog y flujo paso a paso en claim-modal y report-modal", () => {
    const astro = fs.readFileSync(path.join(rootDir, "src/components/ServiceClaimDeleteModals.astro"), "utf-8");
    expect(astro).toContain('id="claim-modal"');
    expect(astro).toContain('id="report-modal"');
    expect(astro).toContain('id="delete-modal"');
    expect(astro).toContain('role="dialog"');
    expect(astro).toContain('aria-modal="true"');
    expect(astro).toContain('data-claim-step="1"');
    expect(astro).toContain('data-claim-step="2"');
    expect(astro).toContain('data-claim-step="3"');
    expect(astro).toContain('data-report-step="1"');
    expect(astro).toContain('data-report-step="2"');
  });

  it("BusinessQualityFeedbackModal.astro está unificado con #report-modal y no duplica open-report-modal-btn", () => {
    const astro = fs.readFileSync(path.join(rootDir, "src/components/BusinessQualityFeedbackModal.astro"), "utf-8");
    expect(astro).not.toContain('id="open-report-modal-btn"');
    expect(astro).toContain('data-open-modal="report-modal"');
  });

  it("DashboardAdmin.astro soporta aprobar/rechazar reportes con mensaje y control de actividad de usuarios", () => {
    const admin = fs.readFileSync(path.join(rootDir, "src/components/DashboardAdmin.astro"), "utf-8");
    expect(admin).toContain("approve-report-btn");
    expect(admin).toContain("reject-report-btn");
    expect(admin).toContain("decisionNotes");
    expect(admin).toContain("buildUserActivityMap");
    expect(admin).toContain('id="user-activity-sort"');
    expect(admin).toContain('id="users-activity-summary"');
  });

  it("DashboardUser.astro muestra los reportes del usuario, su actividad y las notas de decisión del admin", () => {
    const userDash = fs.readFileSync(path.join(rootDir, "src/components/DashboardUser.astro"), "utf-8");
    expect(userDash).toContain('id="user-reports-list"');
    expect(userDash).toContain('id="user-activity-stats"');
    expect(userDash).toContain("getUserReports");
    expect(userDash).toContain("decisionNotes");
  });
});
