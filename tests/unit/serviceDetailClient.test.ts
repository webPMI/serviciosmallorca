// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authState: {
    user: null as { uid: string; email: string; displayName: string } | null,
    role: "guest",
    loading: false,
  },
  subscribers: new Set<(state: any) => void>(),
  createServiceClaim: vi.fn().mockResolvedValue("claim-svc-1-user-1"),
  getServiceOverride: vi.fn().mockResolvedValue(null),
  reportClientFailure: vi.fn(),
  initAutomaticClickTracking: vi.fn(),
  checkRateLimit: vi.fn().mockReturnValue({ allowed: true }),
}));

vi.mock("../../src/lib/firebase", () => ({ db: {} }));

vi.mock("../../src/lib/authStore", () => ({
  authStore: {
    getState: () => mocks.authState,
    subscribe: (callback: (state: any) => void) => {
      mocks.subscribers.add(callback);
      return () => mocks.subscribers.delete(callback);
    },
  },
}));

vi.mock("../../src/lib/serviceActions", () => ({
  createServiceClaim: mocks.createServiceClaim,
  buildClaimId: (serviceId: string, uid: string) => `claim-${serviceId}-${uid}`,
}));

vi.mock("../../src/lib/serviceOverrides", () => ({
  getServiceOverride: mocks.getServiceOverride,
  mergeServiceWithOverride: (service: any) => service,
}));

vi.mock("../../src/lib/managerSecurityEngine", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/lib/managerSecurityEngine")>();
  return { ...actual, checkRateLimit: mocks.checkRateLimit };
});

vi.mock("../../src/lib/clientTelemetry", () => ({
  reportClientFailure: mocks.reportClientFailure,
}));

vi.mock("../../src/lib/conversionTracking", () => ({
  initAutomaticClickTracking: mocks.initAutomaticClickTracking,
}));

import { initServiceDetailClient } from "../../src/scripts/service-detail-client";

function renderServiceDetailDom(): void {
  document.documentElement.lang = "es";
  document.body.innerHTML = `
    <script type="application/json" id="service-static-data">
      {"labels":{"claimDuplicate":"Duplicado","claimAlreadyClaimed":"Ya reclamado","claimRejected":"Reclamación rechazada","claimRateLimited":"Límite","claimMissingEvidence":"Falta evidencia","claimSubmissionFailed":"Error","claimInvalidName":"Nombre inválido","claimInvalidEmail":"Email inválido","claimInvalidPhone":"Teléfono inválido","claimInvalidTaxId":"CIF inválido","claimInvalidDocument":"Documento inválido","claimInvalidContact":"Revisa contacto","claimInvalidEvidence":"Revisa evidencia"}}
    </script>
    <button type="button" id="open-claim-modal-btn" data-open-modal="claim-modal">Reclamar</button>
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
            <button type="submit" id="claim-submit-btn">Submit</button>
          </div>
        </form>
      </div>
    </div>
  `;
}

describe("service-detail-client claim flow", () => {
  let assignSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.subscribers.clear();
    mocks.authState.user = null;
    mocks.authState.loading = false;
    assignSpy = vi.fn();
    const location = new URL("https://serviciosmallorca.com/es/servicios/negocio-test");
    Object.defineProperty(location, "assign", { value: assignSpy });
    Object.defineProperty(window, "location", {
      value: location,
      writable: true,
      configurable: true,
    });
    renderServiceDetailDom();
  });

  afterEach(() => {
    document.body.innerHTML = "";
    vi.useRealTimers();
  });

  it("preserves claim intent and return URL when a visitor starts a claim", async () => {
    initServiceDetailClient();

    document.getElementById("open-claim-modal-btn")!.click();
    await vi.waitFor(() => expect(assignSpy).toHaveBeenCalledTimes(1));
    expect(assignSpy.mock.calls[0][0]).toContain("/es/login?returnTo=");
    expect(assignSpy.mock.calls[0][0]).toContain("intent%3Dclaim");
  });

  it("waits for auth initialization before redirecting an unauthenticated visitor", async () => {
    mocks.authState.loading = true;
    initServiceDetailClient();

    document.getElementById("open-claim-modal-btn")!.click();
    await Promise.resolve();
    expect(assignSpy).not.toHaveBeenCalled();

    mocks.authState.loading = false;
    mocks.subscribers.forEach((callback) => callback({ user: null, loading: false }));
    await vi.waitFor(() => expect(assignSpy).toHaveBeenCalledTimes(1));
  });

  it("validates the evidence and submits the claim with the authenticated owner", async () => {
    mocks.authState.user = { uid: "user-1", email: "ana@empresa.es", displayName: "Ana López" };
    initServiceDetailClient();

    document.getElementById("open-claim-modal-btn")!.click();
    const claimModal = document.getElementById("claim-modal")!;
    await vi.waitFor(() => expect(claimModal.style.display).toBe("flex"));
    expect((document.getElementById("claim-email") as HTMLInputElement).value).toBe("ana@empresa.es");
    expect((document.getElementById("claim-name") as HTMLInputElement).value).toBe("Ana López");

    (document.getElementById("claim-phone") as HTMLInputElement).value = "+34 600 111 222";
    document.getElementById("claim-next-step-1")!.click();
    expect((document.querySelector('[data-claim-step="2"]') as HTMLElement).style.display).toBe("block");

    (document.getElementById("claim-cif") as HTMLInputElement).value = "B12345678";
    (document.getElementById("claim-document-url") as HTMLInputElement).value = "http://inseguro.es/doc.pdf";
    document.getElementById("claim-next-step-2")!.click();
    expect(document.getElementById("claim-alert-error")!.textContent).toBe("Documento inválido");
    expect(mocks.createServiceClaim).not.toHaveBeenCalled();

    (document.getElementById("claim-document-url") as HTMLInputElement).value = "https://drive.google.com/doc.pdf";
    document.getElementById("claim-next-step-2")!.click();
    expect((document.querySelector('[data-claim-step="3"]') as HTMLElement).style.display).toBe("block");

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

  it("reopens the claim modal after returning from login with intent=claim", async () => {
    vi.useFakeTimers();
    mocks.authState.user = { uid: "user-1", email: "ana@empresa.es", displayName: "Ana López" };
    Object.defineProperty(window, "location", {
      value: new URL("https://serviciosmallorca.com/es/servicios/negocio-test?intent=claim"),
      writable: true,
      configurable: true,
    });

    initServiceDetailClient();
    await vi.advanceTimersByTimeAsync(250);

    expect(document.getElementById("claim-modal")!.style.display).toBe("flex");
  });
});
