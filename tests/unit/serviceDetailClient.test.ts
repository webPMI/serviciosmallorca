// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mocks = vi.hoisted(() => ({
  authState: {
    user: null as { uid: string; email: string; displayName: string } | null,
    role: "guest",
    loading: false,
  },
  subscribers: new Set<(s: any) => void>(),
  createServiceClaim: vi.fn().mockResolvedValue("claim-svc-1-user-1"),
  createServiceReport: vi.fn().mockResolvedValue(undefined),
  createServiceDeletionRequest: vi.fn().mockResolvedValue(undefined),
  getServiceOverride: vi.fn().mockResolvedValue(null),
  reportClientFailure: vi.fn(),
  initAutomaticClickTracking: vi.fn(),
  checkRateLimit: vi.fn().mockReturnValue({ allowed: true }),
}));

vi.mock("../../src/lib/firebase", () => ({ db: {} }));

vi.mock("../../src/lib/authStore", () => ({
  authStore: {
    getState: () => mocks.authState,
    subscribe: (cb: (s: any) => void) => {
      mocks.subscribers.add(cb);
      return () => mocks.subscribers.delete(cb);
    },
  },
}));

vi.mock("../../src/lib/serviceActions", () => ({
  createServiceClaim: mocks.createServiceClaim,
  createServiceReport: mocks.createServiceReport,
  createServiceDeletionRequest: mocks.createServiceDeletionRequest,
  buildClaimId: (serviceId: string, uid: string) => `claim-${serviceId}-${uid}`,
}));

vi.mock("../../src/lib/serviceOverrides", () => ({
  getServiceOverride: mocks.getServiceOverride,
  mergeServiceWithOverride: (s: any) => s,
}));

vi.mock("../../src/lib/managerSecurityEngine", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/lib/managerSecurityEngine")>();
  return {
    ...actual,
    checkRateLimit: mocks.checkRateLimit,
  };
});

vi.mock("../../src/lib/clientTelemetry", () => ({
  reportClientFailure: mocks.reportClientFailure,
}));

vi.mock("../../src/lib/conversionTracking", () => ({
  initAutomaticClickTracking: mocks.initAutomaticClickTracking,
}));

import { initServiceDetailClient } from "../../src/scripts/service-detail-client";

function renderServiceDetailDom() {
  document.documentElement.lang = "es";
  document.body.innerHTML = `
    <script type="application/json" id="service-static-data">
      {"labels":{"claimDuplicate":"Duplicado","claimAlreadyClaimed":"Ya reclamado","claimRateLimited":"Límite","claimMissingEvidence":"Falta evidencia","claimSubmissionFailed":"Error"}}
    </script>

    <button type="button" id="unclaimed-notice-claim-btn" data-open-modal="claim-modal">Reclamar</button>
    <button type="button" id="open-report-modal-btn" data-open-modal="report-modal">Reportar</button>
    <button type="button" id="open-delete-modal-btn" data-open-modal="delete-modal">Baja</button>

    <div id="claim-modal" class="custom-modal-overlay" style="display: none;">
      <div class="custom-modal-card">
        <button type="button" data-close-modal="claim-modal">&times;</button>
        <div class="modal-step-pill is-active" data-step-indicator="1">1</div>
        <div class="modal-step-pill" data-step-indicator="2">2</div>
        <div class="modal-step-pill" data-step-indicator="3">3</div>
        <div id="claim-alert-success" style="display: none;">OK</div>
        <div id="claim-alert-error" style="display: none;"></div>
        <form id="claim-form">
          <input type="hidden" id="claim-service-id" value="svc-1" />
          <input type="hidden" id="claim-service-name" value="Negocio Test" />
          <div data-claim-step="1">
            <input id="claim-name" />
            <input id="claim-email" />
            <input id="claim-phone" />
            <button type="button" id="claim-next-step-1">Next 1</button>
          </div>
          <div data-claim-step="2" style="display: none;">
            <input id="claim-cif" />
            <input id="claim-document-url" />
            <button type="button" id="claim-prev-step-2">Prev 2</button>
            <button type="button" id="claim-next-step-2">Next 2</button>
          </div>
          <div data-claim-step="3" style="display: none;">
            <span id="claim-summary-name"></span>
            <span id="claim-summary-email"></span>
            <span id="claim-summary-phone"></span>
            <span id="claim-summary-cif"></span>
            <span id="claim-summary-doc"></span>
            <button type="button" id="claim-prev-step-3">Prev 3</button>
            <button type="submit" id="claim-submit-btn">Enviar</button>
          </div>
        </form>
      </div>
    </div>

    <div id="report-modal" class="custom-modal-overlay" style="display: none;">
      <div class="custom-modal-card">
        <button type="button" data-close-modal="report-modal">&times;</button>
        <div class="modal-step-pill is-active" data-report-step-indicator="1">1</div>
        <div class="modal-step-pill" data-report-step-indicator="2">2</div>
        <div id="report-alert-success" style="display: none;">OK</div>
        <div id="report-alert-error" style="display: none;"></div>
        <form id="report-form">
          <input type="hidden" id="report-service-id" value="svc-1" />
          <input type="hidden" id="report-service-name" value="Negocio Test" />
          <div data-report-step="1">
            <select id="report-category">
              <option value="horario_incorrecto" selected>Horario</option>
              <option value="contacto_invalido">Contacto</option>
            </select>
            <button type="button" id="report-next-step-1">Next 1</button>
          </div>
          <div data-report-step="2" style="display: none;">
            <textarea id="report-description"></textarea>
            <input id="report-email" />
            <button type="button" id="report-prev-step-2">Prev 2</button>
            <button type="submit" id="report-submit-btn">Enviar</button>
          </div>
        </form>
      </div>
    </div>

    <div id="delete-modal" class="custom-modal-overlay" style="display: none;">
      <div class="custom-modal-card">
        <button type="button" data-close-modal="delete-modal">&times;</button>
        <div id="delete-alert-success" style="display: none;">OK</div>
        <div id="delete-alert-error" style="display: none;"></div>
        <form id="delete-form">
          <input type="hidden" id="delete-service-id" value="svc-1" />
          <input type="hidden" id="delete-service-name" value="Negocio Test" />
          <input id="delete-email" />
          <textarea id="delete-reason"></textarea>
          <button type="submit" id="delete-submit-btn">Enviar</button>
        </form>
      </div>
    </div>
  `;
}

describe("service-detail-client (modales, pasos y autenticación)", () => {
  let assignSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authState.user = null;
    mocks.authState.loading = false;
    assignSpy = vi.fn();
    Object.defineProperty(window, "location", {
      value: new URL("https://serviciosmallorca.com/es/servicios/negocio-test"),
      writable: true,
      configurable: true,
    });
    (window.location as any).assign = assignSpy;
    renderServiceDetailDom();
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("redirige a login con intent=claim, report o delete si el usuario no está autenticado", async () => {
    initServiceDetailClient();

    document.getElementById("unclaimed-notice-claim-btn")!.click();
    await vi.waitFor(() => expect(assignSpy).toHaveBeenCalledTimes(1));
    expect(assignSpy.mock.calls[0][0]).toContain("/es/login?returnTo=");
    expect(assignSpy.mock.calls[0][0]).toContain("intent%3Dclaim");

    document.getElementById("open-report-modal-btn")!.click();
    await vi.waitFor(() => expect(assignSpy).toHaveBeenCalledTimes(2));
    expect(assignSpy.mock.calls[1][0]).toContain("intent%3Dreport");

    document.getElementById("open-delete-modal-btn")!.click();
    await vi.waitFor(() => expect(assignSpy).toHaveBeenCalledTimes(3));
    expect(assignSpy.mock.calls[2][0]).toContain("intent%3Ddelete");
  });

  it("abre el modal de reclamación, valida cada paso y envía la solicitud con usuario autenticado", async () => {
    mocks.authState.user = { uid: "user-1", email: "ana@empresa.es", displayName: "Ana López" };
    initServiceDetailClient();

    document.getElementById("unclaimed-notice-claim-btn")!.click();
    const claimModal = document.getElementById("claim-modal")!;
    await vi.waitFor(() => expect(claimModal.style.display).toBe("flex"));

    // Prefill automático
    expect((document.getElementById("claim-email") as HTMLInputElement).value).toBe("ana@empresa.es");
    expect((document.getElementById("claim-name") as HTMLInputElement).value).toBe("Ana López");

    // Paso 1: error si falta teléfono
    document.getElementById("claim-next-step-1")!.click();
    const errBox = document.getElementById("claim-alert-error")!;
    expect(errBox.style.display).toBe("block");

    // Paso 1 válido -> avanza a Paso 2
    (document.getElementById("claim-phone") as HTMLInputElement).value = "+34 600 111 222";
    document.getElementById("claim-next-step-1")!.click();
    expect((document.querySelector('[data-claim-step="2"]') as HTMLElement).style.display).toBe("block");

    // Paso 2: error si URL no es HTTPS
    (document.getElementById("claim-cif") as HTMLInputElement).value = "B12345678";
    (document.getElementById("claim-document-url") as HTMLInputElement).value = "http://inseguro.es/doc.pdf";
    document.getElementById("claim-next-step-2")!.click();
    expect(errBox.style.display).toBe("block");

    // Paso 2 válido -> avanza a Paso 3 y rellena resumen
    (document.getElementById("claim-document-url") as HTMLInputElement).value = "https://drive.google.com/doc.pdf";
    document.getElementById("claim-next-step-2")!.click();
    expect((document.querySelector('[data-claim-step="3"]') as HTMLElement).style.display).toBe("block");
    expect(document.getElementById("claim-summary-cif")!.textContent).toBe("B12345678");

    // Envío del formulario
    document.getElementById("claim-form")!.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
    await vi.waitFor(() => expect(mocks.createServiceClaim).toHaveBeenCalledTimes(1));
    expect(mocks.createServiceClaim).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        serviceId: "svc-1",
        applicantUid: "user-1",
        applicantEmail: "ana@empresa.es",
        businessTaxId: "B12345678",
        documentUrl: "https://drive.google.com/doc.pdf",
      }),
    );
    expect(document.getElementById("claim-alert-success")!.style.display).toBe("block");
  });

  it("permite completar el flujo de reporte en 2 pasos y persiste reporterUid", async () => {
    mocks.authState.user = { uid: "user-99", email: "colaborador@mallorca.es", displayName: "Carlos" };
    initServiceDetailClient();

    document.getElementById("open-report-modal-btn")!.click();
    const reportModal = document.getElementById("report-modal")!;
    await vi.waitFor(() => expect(reportModal.style.display).toBe("flex"));

    document.getElementById("report-next-step-1")!.click();
    expect((document.querySelector('[data-report-step="2"]') as HTMLElement).style.display).toBe("block");

    (document.getElementById("report-description") as HTMLTextAreaElement).value =
      "El horario de los sábados es de 10:00 a 14:00, no cerrado.";
    document.getElementById("report-form")!.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));

    await vi.waitFor(() => expect(mocks.createServiceReport).toHaveBeenCalledTimes(1));
    expect(mocks.createServiceReport).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        serviceId: "svc-1",
        category: "horario_incorrecto",
        reporterUid: "user-99",
        reporterEmail: "colaborador@mallorca.es",
      }),
    );
  });

  it("cierra los modales al pulsar Escape o hacer clic en el overlay", async () => {
    mocks.authState.user = { uid: "user-1", email: "ana@empresa.es", displayName: "Ana" };
    initServiceDetailClient();

    document.getElementById("open-report-modal-btn")!.click();
    const reportModal = document.getElementById("report-modal")!;
    await vi.waitFor(() => expect(reportModal.style.display).toBe("flex"));

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(reportModal.style.display).toBe("none");

    document.getElementById("open-delete-modal-btn")!.click();
    const deleteModal = document.getElementById("delete-modal")!;
    await vi.waitFor(() => expect(deleteModal.style.display).toBe("flex"));

    deleteModal.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(deleteModal.style.display).toBe("none");
  });

  it("reabre automáticamente el modal tras volver del login con ?intent=report", async () => {
    vi.useFakeTimers();
    mocks.authState.user = { uid: "user-1", email: "ana@empresa.es", displayName: "Ana" };
    Object.defineProperty(window, "location", {
      value: new URL("https://serviciosmallorca.com/es/servicios/negocio-test?intent=report"),
      writable: true,
      configurable: true,
    });

    initServiceDetailClient();
    await vi.advanceTimersByTimeAsync(250);

    expect(document.getElementById("report-modal")!.style.display).toBe("flex");
    vi.useRealTimers();
  });
});
