import { describe, it, expect, vi, beforeEach } from "vitest";

const rateLimitMock = vi.hoisted(() => ({
  checkRateLimit: vi.fn().mockResolvedValue({ allowed: true, remaining: 9, resetAt: Date.now() + 60000 }),
  createRateLimitResponse: vi.fn(
    (_rl: unknown, msg: string) => new Response(JSON.stringify({ error: msg }), { status: 429 }),
  ),
}));

vi.mock("../../src/lib/rateLimiter", () => rateLimitMock);
vi.mock("../../src/lib/d1Logger", () => ({
  logToD1: vi.fn().mockResolvedValue(undefined),
}));

import { POST as feedbackPost } from "../../src/pages/api/feedback/submit";
import { POST as reportBusinessPost } from "../../src/pages/api/report-business";
import { POST as trackConversionPost } from "../../src/pages/api/track-conversion";

describe("API Endpoints Security & Validation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    rateLimitMock.checkRateLimit.mockResolvedValue({ allowed: true, remaining: 9, resetAt: Date.now() + 60000 });
  });

  it("POST /api/feedback/submit rechaza payloads inválidos con 400", async () => {
    const req = new Request("https://serviciosmallorca.com/api/feedback/submit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "invalid", title: "x", description: "short" }),
    });
    const res = await feedbackPost({ request: req, locals: {} } as any);
    expect(res.status).toBe(400);
    const json = (await res.json()) as { ok: boolean };
    expect(json.ok).toBe(false);
  });

  it("POST /api/feedback/submit devuelve 429 cuando se supera el rate limit", async () => {
    rateLimitMock.checkRateLimit.mockResolvedValueOnce({ allowed: false, remaining: 0, resetAt: Date.now() + 60000 });
    const req = new Request("https://serviciosmallorca.com/api/feedback/submit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const res = await feedbackPost({ request: req, locals: {} } as any);
    expect(res.status).toBe(429);
  });

  it("POST /api/report-business valida parámetros requeridos", async () => {
    const badReq = new Request("https://serviciosmallorca.com/api/report-business", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ businessSlug: "only-slug" }),
    });
    const badRes = await reportBusinessPost({ request: badReq, locals: {} } as any);
    expect(badRes.status).toBe(400);

    const okReq = new Request("https://serviciosmallorca.com/api/report-business", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        businessSlug: "bar-palma",
        businessName: "Bar Palma",
        issueType: "invalid_contact",
        details: "Teléfono incorrecto",
      }),
    });
    const okRes = await reportBusinessPost({ request: okReq, locals: {} } as any);
    expect(okRes.status).toBe(200);
    const body = (await okRes.json()) as { success: boolean };
    expect(body.success).toBe(true);
  });

  it("POST /api/track-conversion valida serviceId y eventType", async () => {
    const badReq = new Request("https://serviciosmallorca.com/api/track-conversion", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ serviceId: "svc-1" }),
    });
    const badRes = await trackConversionPost({ request: badReq } as any);
    expect(badRes.status).toBe(400);

    const okReq = new Request("https://serviciosmallorca.com/api/track-conversion", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ serviceId: "svc-1", eventType: "whatsapp_click" }),
    });
    const okRes = await trackConversionPost({ request: okReq } as any);
    expect(okRes.status).toBe(200);
    const data = (await okRes.json()) as { ok: boolean };
    expect(data.ok).toBe(true);
  });
});
