import type { APIRoute } from "astro";
import { getD1Binding, logToD1 } from "../../../lib/d1Logger";
import { listHonorTransactions, type HonorBidStatus } from "../../../lib/honorBoardStore";

interface AdminAuthorizationResult {
  authorized: boolean;
  uid?: string;
  error?: string;
  status: number;
}

async function authorizeAdmin(request: Request): Promise<AdminAuthorizationResult> {
  const match = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i);
  if (!match?.[1]) {
    return { authorized: false, error: "Autenticación administrativa requerida.", status: 401 };
  }

  const env = (import.meta as any)?.env || {};
  const apiKey =
    env.PUBLIC_FIREBASE_API_KEY ||
    (typeof process !== "undefined" ? (process as any).env?.PUBLIC_FIREBASE_API_KEY : undefined);
  const projectId =
    env.PUBLIC_FIREBASE_PROJECT_ID ||
    (typeof process !== "undefined" ? (process as any).env?.PUBLIC_FIREBASE_PROJECT_ID : undefined);

  if (!apiKey || !projectId) {
    return { authorized: false, error: "Configuración administrativa no disponible.", status: 503 };
  }

  try {
    const token = match[1].trim();
    const accountResponse = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken: token }),
      },
    );
    if (!accountResponse.ok) {
      return { authorized: false, error: "Sesión administrativa inválida o expirada.", status: 401 };
    }

    const accountData: any = await accountResponse.json();
    const uid = String(accountData?.users?.[0]?.localId || "");
    if (!uid) {
      return { authorized: false, error: "No se pudo identificar al administrador.", status: 401 };
    }

    const profileResponse = await fetch(
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/users/${encodeURIComponent(uid)}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (!profileResponse.ok) {
      return { authorized: false, uid, error: "No se pudo verificar el rol administrativo.", status: 403 };
    }

    const profile: any = await profileResponse.json();
    const role = String(profile?.fields?.role?.stringValue || "");
    if (role !== "admin") {
      return { authorized: false, uid, error: "Se requiere el rol admin.", status: 403 };
    }

    return { authorized: true, uid, status: 200 };
  } catch {
    return { authorized: false, error: "Fallo al verificar el acceso administrativo.", status: 503 };
  }
}

export const prerender = false;

export const GET: APIRoute = async ({ request, locals, url }) => {
  const authorization = await authorizeAdmin(request);
  if (!authorization.authorized) {
    return new Response(JSON.stringify({ success: false, error: authorization.error }), {
      status: authorization.status,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  }

  const rawStatus = url.searchParams.get("status") || "all";
  const status: "all" | HonorBidStatus =
    rawStatus === "confirmed" || rawStatus === "sandbox_recorded" || rawStatus === "rejected" ? rawStatus : "all";
  const limit = Number(url.searchParams.get("limit") || 100);

  const d1 = getD1Binding(locals);
  const ledger = await listHonorTransactions(d1, status, limit);

  await logToD1(d1, {
    level: "INFO",
    category: "PAYMENT",
    message: "Administrador consultó el libro contable de Honor.",
    status: 200,
    url: request.url,
    method: "GET",
    userId: authorization.uid,
    metadata: { status, limit: Math.min(500, Math.max(1, Math.floor(limit))) },
  }).catch((err) => {
    console.error("[AdminHonor] No se pudo registrar la consulta contable:", err);
  });

  return new Response(
    JSON.stringify({
      success: true,
      gatewayMode:
        typeof process !== "undefined" && (process as any).env?.PUBLIC_PAYMENTS_LIVE === "true" ? "live" : "sandbox",
      ...ledger,
    }),
    { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } },
  );
};
