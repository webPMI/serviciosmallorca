import {
  collection,
  doc,
  setDoc,
  getDoc,
  getDocs,
  query,
  where,
  orderBy,
  serverTimestamp,
  updateDoc,
  writeBatch,
  arrayUnion,
  type Firestore,
} from "firebase/firestore";
import { reportClientFailure } from "./clientTelemetry";
import { buildClaimedOverridePayload, getServiceOverrideFresh } from "./serviceOverrides";
import { slugify, sanitizeText, validateHttpsUrl } from "./ownershipValidation";
import { checkRateLimit } from "./managerSecurityEngine";

export type RequestStatus = "pending" | "approved" | "rejected" | "processed";

/** Códigos de error de negocio del flujo de solicitudes (nunca mensajes ambiguos). */
export type ServiceRequestErrorCode =
  | "duplicate_claim"
  | "duplicate_submission"
  | "already_claimed"
  | "claim_already_resolved"
  | "submission_already_resolved"
  | "missing_business"
  | "claim_not_found"
  | "ownership_conflict"
  | "missing_evidence"
  | "rate_limited"
  | "ticket_not_found";

/**
 * Error tipado de las solicitudes de titularidad. La UI lo traduce a un mensaje
 * claro y la telemetría registra el intento (GR-15).
 */
export class ServiceRequestError extends Error {
  constructor(
    public readonly code: ServiceRequestErrorCode,
    message: string,
    public readonly metadata?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ServiceRequestError";
    reportClientFailure(`service_request:${code}`, this, {
      level: "SECURITY",
      category: "AUTH",
      metadata,
    });
  }
}

/** Elimina propiedades con valor `undefined` antes de escribir en Firestore. */
function stripUndefined<T extends Record<string, unknown>>(obj: T): T {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) clean[k] = v;
  }
  return clean as T;
}

/**
 * ID determinista de reclamación: un usuario solo puede tener **una** solicitud
 * por negocio (INV-04). Hace la deduplicación inmune a reintentos y dobles clics.
 */
export function buildClaimId(serviceId: string, applicantUid: string): string {
  return `claim-${serviceId}-${applicantUid}`.replace(/[^\w-]/g, "_").slice(0, 500);
}

export interface ServiceClaim {
  id: string;
  serviceId: string;
  /** Slug canónico de la ficha (para localizar el override sin ambigüedad). */
  serviceSlug?: string;
  serviceName: string;
  applicantUid: string;
  applicantName: string;
  applicantEmail: string;
  applicantPhone: string;
  verificationProof: string;
  /** NIF/CIF/NIE declarado por el solicitante (INV-08 · GR-11). */
  businessTaxId?: string;
  /** Método con el que se acredita la titularidad (INV-01). */
  verificationMethod?:
    "official_document" | "corporate_email" | "phone_sms_otp" | "manual_notarial" | "pending_document";
  /** Enlace https:// al documento acreditativo. */
  documentUrl?: string;
  /** Indica si faltó evidencia documental al crear la solicitud (el equipo la solicitará después). */
  evidenceMissing?: boolean;
  /** Puntuación del motor de seguridad en el momento de la solicitud. */
  securityScore?: number;
  status: RequestStatus;
  reviewedBy?: string;
  reviewedAt?: string;
  decisionNotes?: string;
  createdAt: any;
  updatedAt?: any;
}

export interface ServiceSubmission {
  id: string;
  applicantUid: string;
  applicantName: string;
  applicantEmail: string;
  name: string;
  category: string;
  zone: string;
  address: string;
  phone: string;
  whatsapp?: string;
  email?: string;
  website: string;
  menuUrl?: string;
  schedule?: string;
  image?: string;
  gallery?: string[];
  socialLinks?: {
    instagram?: string;
    facebook?: string;
  };
  servicesProvided?: string[];
  description: string;
  status: RequestStatus;
  reviewedBy?: string;
  reviewedAt?: string;
  decisionNotes?: string;
  createdAt: any;
  updatedAt?: any;
  approvedSlug?: string;
  /** Clave canónica para deduplicar una propuesta por usuario y nombre. */
  duplicateKey?: string;
  /** Nombre normalizado (sin acentos ni símbolos) usado para auditoría. */
  normalizedName?: string;
}

export interface ServiceDeletionRequest {
  id: string;
  serviceId: string;
  serviceName: string;
  applicantUid: string;
  applicantEmail: string;
  reason: string;
  status: RequestStatus;
  createdAt: any;
  updatedAt?: any;
}

export type ReportCategory =
  "horario_incorrecto" | "ubicacion_erronea" | "contacto_invalido" | "negocio_cerrado" | "sugerencia_cambio" | "otro";

export interface ServiceReport {
  id: string;
  serviceId: string;
  serviceName: string;
  reporterUid?: string;
  reporterEmail?: string;
  category: ReportCategory;
  description: string;
  status: RequestStatus;
  createdAt: any;
  updatedAt?: any;
}

// -----------------------------------------------------------------------------
// SERVICE CLAIMS (Reclamación de negocio persistida en Firestore)
// -----------------------------------------------------------------------------
/**
 * Crea una reclamación de titularidad con **deduplicación real** (INV-04):
 *  1. El ID es determinista (`serviceId` + `uid`), así un reintento no genera duplicados.
 *  2. Se comprueba que el usuario no tenga ya una solicitud para ese negocio.
 *  3. Se comprueba que la ficha no esté ya gestionada por otro titular.
 *  4. La evidencia (CIF/NIF + documento HTTPS) es **opcional al crear**: si falta,
 *     la solicitud se guarda como `pending` con `evidenceMissing: true` para que
 *     el equipo solicite la documentación antes de aprobar. Nunca se bloquea el
 *     envío solo por falta de evidencia inicial.
 *
 * @throws {ServiceRequestError} `duplicate_claim` | `already_claimed` | `rate_limited`
 */
export async function createServiceClaim(
  db: Firestore,
  claim: Omit<ServiceClaim, "status" | "createdAt">,
): Promise<string> {
  const claimId = claim.id?.trim() ? claim.id : buildClaimId(claim.serviceId, claim.applicantUid);

  // Deduce si falta evidencia para que el equipo la solicite después (no bloquea el envío)
  const hasEvidence =
    Boolean(claim.businessTaxId?.trim()) &&
    Boolean(claim.verificationMethod) &&
    Boolean(claim.documentUrl) &&
    validateHttpsUrl(claim.documentUrl ?? "").valid;

  const verificationMethod = claim.verificationMethod
    ? claim.verificationMethod
    : hasEvidence
      ? "official_document"
      : "pending_document";

  // 0) Rate limiting (P2-6 / INV-04): control de bombardeo en la creación de solicitudes
  const claimRate = checkRateLimit(`claim:${claim.applicantUid}:${claim.serviceId}`, 5, 60000);
  if (!claimRate.allowed) {
    throw new ServiceRequestError(
      "rate_limited",
      "Demasiadas solicitudes de reclamación en poco tiempo. Por favor espera un momento antes de volver a intentarlo.",
      { applicantUid: claim.applicantUid, serviceId: claim.serviceId },
    );
  }

  // 1) Deduplicación: ¿ya existe una solicitud con este ID determinista?
  let existingClaim: ServiceClaim | null = null;
  try {
    const snap = await getDoc(doc(db, "service_claims", claimId));
    const exists = typeof snap.exists === "function" ? snap.exists() : Boolean(snap.exists);
    existingClaim = exists ? ((snap.data() as ServiceClaim) ?? null) : null;
  } catch (error) {
    reportClientFailure("createServiceClaim/preflight", error, {
      category: "DATABASE",
      resource: claimId,
    });
    throw error;
  }

  if (existingClaim) {
    if (existingClaim.status === "approved") {
      throw new ServiceRequestError(
        "already_claimed",
        "Esta reclamación ya fue aprobada y la ficha está gestionada por su titular. No puedes crear otra solicitud para la misma ficha.",
        { claimId, status: existingClaim.status },
      );
    }
    throw new ServiceRequestError(
      "duplicate_claim",
      existingClaim.status === "rejected"
        ? "Tu solicitud anterior fue rechazada. Esta reclamación ya está cerrada y no puede enviarse de nuevo."
        : "Ya existe una solicitud de titularidad para este negocio con tu cuenta. Espera la resolución del equipo antes de volver a reclamarlo.",
      { claimId, status: existingClaim.status },
    );
  }

  // 2) ¿La ficha pertenece ya a otro titular verificado?
  const slug = claim.serviceSlug || claim.serviceId;
  const override = await getServiceOverrideFresh(db, slug);
  if (override?.claimedByUid && override.claimedByUid !== claim.applicantUid) {
    throw new ServiceRequestError(
      "already_claimed",
      "Esta ficha ya está gestionada por su titular verificado. Si eres el titular legítimo, contacta con el equipo para impugnar la titularidad.",
      { slug, claimedByUid: override.claimedByUid },
    );
  }

  try {
    await setDoc(
      doc(db, "service_claims", claimId),
      stripUndefined({
        ...claim,
        id: claimId,
        status: "pending",
        verificationMethod,
        evidenceMissing: !hasEvidence,
        createdAt: serverTimestamp(),
      }),
    );
  } catch (error) {
    reportClientFailure("createServiceClaim/write", error, {
      category: "DATABASE",
      resource: claimId,
    });
    throw error;
  }

  return claimId;
}

export async function getUserClaims(db: Firestore, uid: string): Promise<ServiceClaim[]> {
  try {
    const q = query(collection(db, "service_claims"), where("applicantUid", "==", uid));
    const snapshot = await getDocs(q);
    const remoteItems = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }) as ServiceClaim);

    return remoteItems.sort((a, b) => {
      const timeA =
        (a.createdAt as any)?.toMillis?.() ||
        (a.createdAt as any)?.seconds ||
        (typeof a.createdAt === "string" ? new Date(a.createdAt).getTime() : 0);
      const timeB =
        (b.createdAt as any)?.toMillis?.() ||
        (b.createdAt as any)?.seconds ||
        (typeof b.createdAt === "string" ? new Date(b.createdAt).getTime() : 0);
      return timeB - timeA;
    });
  } catch (error) {
    reportClientFailure("getClaims/read", error, { category: "DATABASE" });
    throw error;
  }
}

export async function getAllClaims(db: Firestore): Promise<ServiceClaim[]> {
  try {
    const q = query(collection(db, "service_claims"), orderBy("createdAt", "desc"));
    const snapshot = await getDocs(q);
    const remoteItems = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }) as ServiceClaim);

    return remoteItems.sort((a, b) => {
      const timeA =
        (a.createdAt as any)?.toMillis?.() ||
        (a.createdAt as any)?.seconds ||
        (typeof a.createdAt === "string" ? new Date(a.createdAt).getTime() : 0);
      const timeB =
        (b.createdAt as any)?.toMillis?.() ||
        (b.createdAt as any)?.seconds ||
        (typeof b.createdAt === "string" ? new Date(b.createdAt).getTime() : 0);
      return timeB - timeA;
    });
  } catch (error) {
    reportClientFailure("getClaims/read", error, { category: "DATABASE" });
    throw error;
  }
}

/**
 * Decisión del administrador sobre una reclamación.
 * Al aprobar, `applicantUid` y `serviceId` son **obligatorios**: es imposible
 * ascender a `manager` sin negocio asignado (INV-03 · P0-5).
 */
export interface ClaimDecision {
  applicantUid?: string;
  serviceId?: string;
  serviceSlug?: string;
  /** UID del administrador que decide (trazabilidad INV-08). */
  reviewerUid?: string;
  /** Notas internas de la decisión. */
  notes?: string;
  /** Reasignar una ficha ya gestionada por otro titular (por defecto, se bloquea). */
  force?: boolean;
}

/** Resuelve el slug canónico de una ficha sin importar el catálogo.
 *
 * Importar `data/services` desde aquí arrastraba el catálogo completo (~6 MB) al bundle
 * de cliente de las fichas de detalle y de /servicios/nuevo. La información necesaria
 * viaja en la propia solicitud (`serviceSlug`) y, si faltara, se degrada al `serviceId`.
 */
function resolveServiceSlug(claim: ServiceClaim, serviceId: string, explicitSlug?: string): string {
  return explicitSlug || claim.serviceSlug || serviceId;
}

/**
 * Resuelve una reclamación.
 *
 * Aprobación (INV-02/INV-03/INV-05/INV-08): se aplica en **un batch atómico** que
 *  - marca la solicitud como aprobada con revisor y fecha,
 *  - asigna el rol `manager` **junto al negocio** en `managedServices` (nunca vacío, nunca degrada a un admin),
 *  - transfiere la titularidad del override al solicitante con el sello firmado por el admin
 *    y la evidencia real aportada (`businessTaxId` + `documentUrl`).
 *
 * Rechazo: solo actualiza la solicitud, sin efectos sobre el rol ni la ficha.
 *
 * @throws {ServiceRequestError} `missing_business` | `claim_not_found` | `ownership_conflict`
 */
export async function updateClaimStatus(
  db: Firestore,
  claimId: string,
  status: RequestStatus,
  decision: ClaimDecision = {},
): Promise<void> {
  if (status === "approved") {
    const applicantUid = decision.applicantUid?.trim();
    const serviceId = decision.serviceId?.trim();
    if (!applicantUid || !serviceId) {
      throw new ServiceRequestError(
        "missing_business",
        "No se puede aprobar una reclamación sin solicitante y negocio identificados: nunca se otorga el rol manager sin ficha asignada.",
        { claimId },
      );
    }
  }

  const claimSnap = await getDoc(doc(db, "service_claims", claimId));
  const claimExists = typeof claimSnap.exists === "function" ? claimSnap.exists() : Boolean(claimSnap.exists);
  if (!claimExists) {
    throw new ServiceRequestError("claim_not_found", `La reclamación ${claimId} no existe o fue eliminada.`, {
      claimId,
    });
  }
  const claim = claimSnap.data() as ServiceClaim;

  if (status !== "approved" && status !== "rejected") {
    throw new ServiceRequestError(
      "claim_already_resolved",
      "Una reclamación solo puede aprobarse o rechazarse como resolución final.",
      { claimId, status },
    );
  }

  if (status !== "approved") {
    if (claim.status === "approved") {
      throw new ServiceRequestError(
        "claim_already_resolved",
        "No puedes rechazar una reclamación que ya fue aprobada.",
        { claimId, status: claim.status },
      );
    }
    if (claim.status === "rejected") {
      return;
    }
    await updateDoc(doc(db, "service_claims", claimId), {
      status,
      reviewedBy: decision.reviewerUid ?? null,
      reviewedAt: new Date().toISOString(),
      ...(decision.notes ? { decisionNotes: decision.notes } : {}),
      updatedAt: serverTimestamp(),
    });
    return;
  }

  if (claim.status === "approved") {
    return;
  }
  if (claim.status === "rejected") {
    throw new ServiceRequestError(
      "claim_already_resolved",
      "Una reclamación rechazada no puede aprobarse posteriormente.",
      { claimId, status: claim.status },
    );
  }

  // ── Aprobación: el negocio y el solicitante son obligatorios ───────────────
  const applicantUid = decision.applicantUid?.trim();
  const serviceId = decision.serviceId?.trim();
  if (!applicantUid || !serviceId) {
    throw new ServiceRequestError(
      "missing_business",
      "No se puede aprobar una reclamación sin solicitante y negocio identificados: nunca se otorga el rol manager sin ficha asignada.",
      { claimId },
    );
  }

  if (claim.applicantUid !== applicantUid || claim.serviceId !== serviceId) {
    throw new ServiceRequestError(
      "ownership_conflict",
      "Los datos del solicitante o del negocio no coinciden con la reclamación almacenada.",
      { claimId },
    );
  }

  const slug = resolveServiceSlug(claim, serviceId, decision.serviceSlug);
  const documentUrl =
    claim.documentUrl || (claim.verificationProof?.startsWith("https://") ? claim.verificationProof : undefined);
  const verificationMethod = claim.verificationMethod ?? (documentUrl ? "official_document" : undefined);
  if (!documentUrl || !verificationMethod || !validateHttpsUrl(documentUrl).valid) {
    throw new ServiceRequestError(
      "missing_evidence",
      "No se puede aprobar la reclamación sin método de acreditación y documento HTTPS revisados.",
      { claimId, slug },
    );
  }
  const [existingOverride, userSnap] = await Promise.all([
    getServiceOverrideFresh(db, slug),
    getDoc(doc(db, "users", applicantUid)),
  ]);

  if (existingOverride?.claimedByUid && existingOverride.claimedByUid !== applicantUid && !decision.force) {
    throw new ServiceRequestError(
      "ownership_conflict",
      "La ficha ya está asignada a otro titular verificado. Revoca esa titularidad antes de reasignarla.",
      { slug, claimedByUid: existingOverride.claimedByUid },
    );
  }

  const userExists = typeof userSnap.exists === "function" ? userSnap.exists() : Boolean(userSnap.exists);
  const applicantProfile = userExists ? (userSnap.data() as { role?: string }) : undefined;
  const reviewedAt = new Date().toISOString();
  const reviewerUid = decision.reviewerUid ?? "";

  const batch = writeBatch(db);

  batch.update(doc(db, "service_claims", claimId), {
    status: "approved",
    reviewedBy: reviewerUid || null,
    reviewedAt,
    ...(decision.notes ? { decisionNotes: decision.notes } : {}),
    updatedAt: serverTimestamp(),
  });

  batch.set(
    doc(db, "users", applicantUid),
    {
      role: applicantProfile?.role === "admin" ? "admin" : "manager",
      managedServices: arrayUnion(serviceId),
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );

  batch.set(
    doc(db, "service_overrides", slug),
    buildClaimedOverridePayload({
      applicantUid,
      reviewerUid,
      serviceId,
      businessTaxId: claim.businessTaxId || "",
      documentUrl,
      verificationMethod: verificationMethod === "pending_document" ? "official_document" : verificationMethod,
      claimedAt: reviewedAt,
      existingAuditTrail: existingOverride?.auditTrail,
    }),
    { merge: true },
  );

  try {
    await batch.commit();
  } catch (error) {
    reportClientFailure("updateClaimStatus/approve", error, {
      level: "SECURITY",
      category: "DATABASE",
      resource: claimId,
    });
    throw error;
  }
}

// -----------------------------------------------------------------------------
// SERVICE SUBMISSIONS (Alta de nuevo negocio)
// -----------------------------------------------------------------------------
export async function createServiceSubmission(
  db: Firestore,
  submission: Omit<ServiceSubmission, "status" | "createdAt">,
): Promise<void> {
  const subRate = checkRateLimit(`submission:${submission.applicantUid}`, 5, 60000);
  if (!subRate.allowed) {
    throw new ServiceRequestError(
      "rate_limited",
      "Demasiadas propuestas de alta enviadas en poco tiempo. Por favor espera unos minutos antes de enviar otra.",
      { applicantUid: submission.applicantUid },
    );
  }

  const canonicalSlug = slugify(submission.name);
  const duplicateKey = canonicalSlug ? `sub-${submission.applicantUid}-${canonicalSlug}` : submission.id;
  const subRef = doc(db, "service_submissions", duplicateKey);
  const existing = await getDoc(subRef);

  if (existing.exists()) {
    const current = existing.data() as Partial<ServiceSubmission>;
    throw new ServiceRequestError(
      "duplicate_submission",
      current.status === "approved"
        ? "Este negocio ya fue aprobado y publicado. No necesitas enviar otra propuesta."
        : current.status === "rejected"
          ? "Una propuesta anterior para este negocio fue rechazada y esta solicitud está cerrada."
          : "Ya existe una propuesta pendiente para este negocio con tu cuenta.",
      { duplicateKey, status: current.status || "pending" },
    );
  }

  const registryRef = doc(db, "business_submission_registry", canonicalSlug);
  const existingRegistry = await getDoc(registryRef);
  if (existingRegistry.exists()) {
    const registry = existingRegistry.data() as {
      status?: RequestStatus;
      applicantUid?: string;
    };
    throw new ServiceRequestError(
      "duplicate_submission",
      registry.status === "approved"
        ? "Este negocio ya fue aprobado y publicado por otra cuenta."
        : "Otra cuenta ya tiene una propuesta pendiente para este negocio.",
      {
        duplicateKey,
        status: registry.status || "pending",
        applicantUid: registry.applicantUid,
      },
    );
  }

  try {
    const batch = writeBatch(db);
    batch.set(
      subRef,
      stripUndefined({
        ...submission,
        id: duplicateKey,
        duplicateKey,
        normalizedName: canonicalSlug,
        status: "pending",
        createdAt: serverTimestamp(),
      }),
    );
    batch.set(
      registryRef,
      {
        slug: canonicalSlug,
        name: submission.name,
        applicantUid: submission.applicantUid,
        submissionId: duplicateKey,
        status: "pending",
        createdAt: serverTimestamp(),
      },
      { merge: false },
    );
    await batch.commit();
  } catch (error) {
    reportClientFailure("createServiceSubmission/write", error, {
      level: "SECURITY",
      category: "DATABASE",
      resource: duplicateKey,
    });
    throw error;
  }
}

export async function getUserSubmissions(db: Firestore, uid: string): Promise<ServiceSubmission[]> {
  try {
    const q = query(collection(db, "service_submissions"), where("applicantUid", "==", uid));
    const snapshot = await getDocs(q);
    const items = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }) as ServiceSubmission);
    return items.sort((a, b) => {
      const timeA = (a.createdAt as any)?.toMillis?.() || (a.createdAt as any)?.seconds || 0;
      const timeB = (b.createdAt as any)?.toMillis?.() || (b.createdAt as any)?.seconds || 0;
      return timeB - timeA;
    });
  } catch (error) {
    reportClientFailure("readCollection", error, { category: "DATABASE" });
    return [];
  }
}

export async function getAllSubmissions(db: Firestore): Promise<ServiceSubmission[]> {
  try {
    const q = query(collection(db, "service_submissions"), orderBy("createdAt", "desc"));
    const snapshot = await getDocs(q);
    return snapshot.docs.map((d) => ({ id: d.id, ...d.data() }) as ServiceSubmission);
  } catch (error) {
    reportClientFailure("readCollection", error, { category: "DATABASE" });
    return [];
  }
}

export async function updateSubmissionStatus(
  db: Firestore,
  submissionId: string,
  status: RequestStatus,
  reviewerUid?: string,
  notes?: string,
): Promise<{ slug?: string } | void> {
  const subRef = doc(db, "service_submissions", submissionId);
  const snap = await getDoc(subRef);
  if (!snap.exists()) {
    throw new Error(`Solicitud de alta ${submissionId} no encontrada`);
  }
  const submission = snap.data() as ServiceSubmission;
  const cleanNotes = notes?.trim() || undefined;

  if (submission.status === "approved") {
    return { slug: submission.approvedSlug || slugify(submission.name) };
  }
  if (submission.status === "rejected") {
    if (status === "approved") {
      throw new ServiceRequestError(
        "submission_already_resolved",
        "Una propuesta rechazada no puede aprobarse ni volver a publicarse.",
        { submissionId, status: submission.status },
      );
    }
    return;
  }

  if (status !== "approved") {
    const batch = writeBatch(db);
    batch.update(subRef, {
      status,
      updatedAt: serverTimestamp(),
      reviewedAt: new Date().toISOString(),
      ...(reviewerUid ? { reviewedBy: reviewerUid } : {}),
      ...(cleanNotes ? { decisionNotes: cleanNotes } : {}),
    });
    batch.delete(doc(db, "business_submission_registry", slugify(submission.name)));
    await batch.commit();
    return;
  }

  // Generar slug canónico a partir del nombre comercial (Vía B · INV-02)
  const baseSlug = slugify(submission.name || "nuevo-negocio");
  const slug = baseSlug || `negocio-${submission.id}`;
  const nowIso = new Date().toISOString();

  const batch = writeBatch(db);

  // 1. Actualizar estado de la solicitud con el slug aprobado (sin campos undefined)
  batch.update(subRef, {
    status: "approved",
    approvedSlug: slug,
    ...(reviewerUid ? { reviewedBy: reviewerUid } : {}),
    ...(cleanNotes ? { decisionNotes: cleanNotes } : {}),
    reviewedAt: nowIso,
    updatedAt: serverTimestamp(),
  });
  batch.set(
    doc(db, "business_submission_registry", slug),
    {
      slug,
      name: submission.name,
      applicantUid: submission.applicantUid,
      submissionId: submissionId,
      status: "approved",
      approvedSlug: slug,
      reviewedBy: reviewerUid || null,
      reviewedAt: nowIso,
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );

  // 2. Crear override base para que el titular comience a gestionar su ficha y sea visible en /servicios/[slug] (INV-02)
  batch.set(
    doc(db, "service_overrides", slug),
    stripUndefined({
      ownerUid: submission.applicantUid,
      isClaimed: true,
      claimedByUid: submission.applicantUid,
      claimedAt: nowIso,
      registeredAt: nowIso,
      ...(submission.name ? { name: submission.name } : {}),
      ...(submission.category ? { category: submission.category } : {}),
      ...(submission.zone ? { zone: submission.zone } : {}),
      ...(submission.address ? { address: submission.address } : {}),
      ...(submission.phone ? { phone: submission.phone } : {}),
      ...(submission.whatsapp ? { whatsapp: submission.whatsapp } : {}),
      ...(submission.email ? { email: submission.email } : {}),
      ...(submission.website ? { website: submission.website } : {}),
      ...(submission.menuUrl ? { menuUrl: submission.menuUrl } : {}),
      ...(submission.schedule ? { schedule: submission.schedule } : {}),
      ...(submission.image ? { image: submission.image } : {}),
      ...(submission.gallery && submission.gallery.length > 0 ? { gallery: submission.gallery } : {}),
      ...(submission.socialLinks ? { socialLinks: stripUndefined(submission.socialLinks) } : {}),
      creationSource: "user_submission",
      createdByUid: submission.applicantUid,
      createdByName: submission.applicantName,
      sourceSubmissionId: submissionId,
      ...(submission.servicesProvided && submission.servicesProvided.length > 0
        ? { servicesProvided: { es: submission.servicesProvided } }
        : {}),
      fullDescription: {
        es: submission.description || "",
      },
      status: "open",
      confidenceScore: 85,
      verificationStatus: "verified_community",
      trustLevel: "level_2_community",
      updatedAt: serverTimestamp(),
      auditTrail: [
        {
          id: `audit-${Date.now()}`,
          timestamp: nowIso,
          action: "created",
          fieldChanged: "status,ownerUid,isClaimed",
          newValue: { status: "open", ownerUid: submission.applicantUid, isClaimed: true },
          authorRole: "admin",
          authorUid: reviewerUid || "system_admin",
          reason: `Propuesta de alta aprobada (solicitud ${submissionId})`,
        },
      ],
    }),
    { merge: true },
  );

  // 3. Asignar rol manager al solicitante (sin degradar a un admin) y vincular la ficha (INV-03)
  if (submission.applicantUid) {
    let applicantRole: string | undefined;
    try {
      const userSnap = await getDoc(doc(db, "users", submission.applicantUid));
      const userExists = typeof userSnap.exists === "function" ? userSnap.exists() : Boolean(userSnap.exists);
      applicantRole = userExists ? (userSnap.data() as { role?: string })?.role : undefined;
    } catch {
      // Si no existe aún o falla la lectura, se asigna manager
    }
    batch.set(
      doc(db, "users", submission.applicantUid),
      {
        role: applicantRole === "admin" ? "admin" : "manager",
        managedServices: arrayUnion(slug),
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
  }

  try {
    await batch.commit();
    return { slug };
  } catch (error) {
    reportClientFailure("updateSubmissionStatus/approve", error, {
      level: "SECURITY",
      category: "DATABASE",
      resource: submissionId,
    });
    throw error;
  }
}

// -----------------------------------------------------------------------------
// SERVICE DELETIONS (Solicitud de baja / derecho de supresión)
// -----------------------------------------------------------------------------
export async function createServiceDeletionRequest(
  db: Firestore,
  request: Omit<ServiceDeletionRequest, "status" | "createdAt">,
): Promise<void> {
  const delRate = checkRateLimit(`deletion:${request.applicantUid}:${request.serviceId}`, 3, 60000);
  if (!delRate.allowed) {
    throw new ServiceRequestError(
      "rate_limited",
      "Demasiadas solicitudes de baja en poco tiempo. Por favor espera un momento.",
      { applicantUid: request.applicantUid, serviceId: request.serviceId },
    );
  }

  const delRef = doc(db, "service_deletion_requests", request.id);
  await setDoc(
    delRef,
    stripUndefined({
      ...request,
      status: "pending",
      createdAt: serverTimestamp(),
    }),
  );
}

export async function getUserDeletionRequests(db: Firestore, uid: string): Promise<ServiceDeletionRequest[]> {
  try {
    const q = query(collection(db, "service_deletion_requests"), where("applicantUid", "==", uid));
    const snapshot = await getDocs(q);
    const items = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }) as ServiceDeletionRequest);
    return items.sort((a, b) => {
      const timeA = (a.createdAt as any)?.toMillis?.() || (a.createdAt as any)?.seconds || 0;
      const timeB = (b.createdAt as any)?.toMillis?.() || (b.createdAt as any)?.seconds || 0;
      return timeB - timeA;
    });
  } catch (error) {
    reportClientFailure("readCollection", error, { category: "DATABASE" });
    return [];
  }
}

export async function getAllDeletionRequests(db: Firestore): Promise<ServiceDeletionRequest[]> {
  try {
    const q = query(collection(db, "service_deletion_requests"), orderBy("createdAt", "desc"));
    const snapshot = await getDocs(q);
    return snapshot.docs.map((d) => ({ id: d.id, ...d.data() }) as ServiceDeletionRequest);
  } catch (error) {
    reportClientFailure("readCollection", error, { category: "DATABASE" });
    return [];
  }
}

export async function updateDeletionRequestStatus(
  db: Firestore,
  requestId: string,
  status: RequestStatus,
): Promise<void> {
  const reqRef = doc(db, "service_deletion_requests", requestId);
  await updateDoc(reqRef, {
    status,
    updatedAt: serverTimestamp(),
  });
}

// -----------------------------------------------------------------------------
// SERVICE REPORTS & SUGGESTIONS (Reportes de datos y sugerencias de cambio)
// -----------------------------------------------------------------------------

export async function createServiceReport(
  db: Firestore,
  data: Omit<ServiceReport, "status" | "createdAt" | "updatedAt">,
): Promise<void> {
  const reportKey = data.reporterUid ? `report:${data.reporterUid}` : `report:${data.serviceId}`;
  const repRate = checkRateLimit(reportKey, 5, 60000);
  if (!repRate.allowed) {
    throw new ServiceRequestError(
      "rate_limited",
      "Demasiados reportes enviados en poco tiempo. Por favor espera un momento.",
      { serviceId: data.serviceId },
    );
  }

  const docRef = doc(db, "service_reports", data.id);
  await setDoc(
    docRef,
    stripUndefined({
      ...data,
      status: "pending",
      createdAt: serverTimestamp(),
    }),
  );
}

export async function getAllReports(db: Firestore): Promise<ServiceReport[]> {
  try {
    const q = query(collection(db, "service_reports"), orderBy("createdAt", "desc"));
    const snapshot = await getDocs(q);
    return snapshot.docs.map((d) => ({ id: d.id, ...d.data() }) as ServiceReport);
  } catch (error) {
    reportClientFailure("readCollection", error, { category: "DATABASE" });
    return [];
  }
}

export async function updateReportStatus(db: Firestore, reportId: string, status: RequestStatus): Promise<void> {
  const repRef = doc(db, "service_reports", reportId);
  await updateDoc(repRef, {
    status,
    updatedAt: serverTimestamp(),
  });
}

// -----------------------------------------------------------------------------
// SERVICE CHAT (Mensajes entre usuarios y managers/tiécnicos)
// -----------------------------------------------------------------------------

export interface ServiceChatMessage {
  id: string;
  chatId: string;
  senderUid: string;
  senderName: string;
  senderRole: "user" | "manager" | "admin" | "technician";
  message: string;
  createdAt: any;
  read: boolean;
}

/**
 * ID determinista del chat: un usuario y un negocio tienen un único hilo de chat.
 */
export function buildChatId(serviceId: string, userUid: string): string {
  return `chat-${serviceId}-${userUid}`.replace(/[^\\w-]/g, "_").slice(0, 500);
}

/**
 * Envía un mensaje al chat de un servicio.
 * @throws {ServiceRequestError} `rate_limited`
 */
export async function sendServiceChatMessage(
  db: Firestore,
  chatId: string,
  senderUid: string,
  senderName: string,
  senderRole: ServiceChatMessage["senderRole"],
  message: string,
): Promise<string> {
  const cleanMessage = sanitizeText(message, 1000);
  if (!cleanMessage) {
    throw new ServiceRequestError("missing_evidence", "El mensaje no puede estar vacío.", { chatId });
  }

  const msgRate = checkRateLimit(`chat:${senderUid}:${chatId}`, 10, 60000);
  if (!msgRate.allowed) {
    throw new ServiceRequestError(
      "rate_limited",
      "Demasiados mensajes enviados en poco tiempo. Espera un momento antes de escribir de nuevo.",
      { senderUid, chatId },
    );
  }

  const messageId = `msg-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  const msgRef = doc(db, "service_chat_messages", messageId);

  await setDoc(
    msgRef,
    stripUndefined({
      id: messageId,
      chatId,
      senderUid,
      senderName,
      senderRole,
      message: cleanMessage,
      createdAt: serverTimestamp(),
      read: false,
    }),
  );

  return messageId;
}

/**
 * Obtiene los mensajes de un chat ordenados de más antiguo a más reciente.
 */
export async function getServiceChatMessages(db: Firestore, chatId: string): Promise<ServiceChatMessage[]> {
  try {
    const q = query(
      collection(db, "service_chat_messages"),
      where("chatId", "==", chatId),
      orderBy("createdAt", "asc"),
    );
    const snapshot = await getDocs(q);
    return snapshot.docs.map((d) => ({ id: d.id, ...d.data() }) as ServiceChatMessage);
  } catch (error) {
    reportClientFailure("getServiceChatMessages/read", error, { category: "DATABASE", resource: chatId });
    throw error;
  }
}

/**
 * Marca los mensajes no leídos de un chat como leídos para un usuario dado.
 */
export async function markChatMessagesAsRead(db: Firestore, chatId: string, readerUid: string): Promise<void> {
  try {
    const q = query(
      collection(db, "service_chat_messages"),
      where("chatId", "==", chatId),
      where("read", "==", false),
      where("senderUid", "!=", readerUid),
    );
    const snapshot = await getDocs(q);
    const batch = writeBatch(db);
    for (const docSnap of snapshot.docs) {
      batch.update(docSnap.ref, { read: true });
    }
    if (snapshot.docs.length > 0) {
      await batch.commit();
    }
  } catch (error) {
    reportClientFailure("markChatMessagesAsRead/update", error, { category: "DATABASE", resource: chatId });
    throw error;
  }
}

/**
 * Cuenta los mensajes no leídos de un chat para un usuario dado.
 */
export async function countUnreadChatMessages(db: Firestore, chatId: string, readerUid: string): Promise<number> {
  try {
    const q = query(
      collection(db, "service_chat_messages"),
      where("chatId", "==", chatId),
      where("read", "==", false),
      where("senderUid", "!=", readerUid),
    );
    const snapshot = await getDocs(q);
    return snapshot.size;
  } catch (error) {
    reportClientFailure("countUnreadChatMessages/read", error, { category: "DATABASE", resource: chatId });
    return 0;
  }
}

// -----------------------------------------------------------------------------
// SERVICE TICKETS (Comunicación Usuario ↔ Admin)
// -----------------------------------------------------------------------------

export type TicketCategory = "queja" | "sugerencia" | "reclamacion" | "felicitacion" | "consulta";
export type TicketStatus = "abierto" | "en_proceso" | "respondido" | "cerrado" | "rechazado";

export interface ServiceTicket {
  id: string;
  ticketNumber: string;
  serviceId?: string;
  serviceName?: string;
  serviceSlug?: string;
  applicantUid: string;
  applicantName: string;
  applicantEmail?: string;
  category: TicketCategory;
  subject: string;
  description: string;
  status: TicketStatus;
  adminResponse?: string;
  adminResponseAt?: string;
  adminUid?: string;
  createdAt: any;
  updatedAt?: any;
  closedAt?: any;
}

/**
 * ID determinista de ticket.
 */
export function buildTicketId(applicantUid: string, category: TicketCategory): string {
  const ts = Date.now().toString(36);
  const random = Math.random().toString(36).slice(2, 7);
  return `ticket-${applicantUid}-${category}-${ts}-${random}`.replace(/[^\w-]/g, "_").slice(0, 500);
}

/**
 * Genera número de ticket legible (ej: QT-2026-0001).
 */
export function generateTicketNumber(category: TicketCategory): string {
  const prefixMap: Record<TicketCategory, string> = {
    queja: "QT",
    sugerencia: "SG",
    reclamacion: "RC",
    felicitacion: "FC",
    consulta: "CQ",
  };
  const date = new Date();
  const year = date.getFullYear();
  const seq = Math.floor(Math.random() * 9000) + 1000;
  return `${prefixMap[category]}-${year}-${seq}`;
}

/**
 * Crea un nuevo ticket de comunicación usuario → admin.
 * @throws {ServiceRequestError} `rate_limited`
 */
export async function createServiceTicket(
  db: Firestore,
  ticket: Omit<ServiceTicket, "status" | "createdAt" | "updatedAt">,
): Promise<string> {
  const ticketId = ticket.id || buildTicketId(ticket.applicantUid, ticket.category);
  const ticketNumber = generateTicketNumber(ticket.category);

  const rateKey = `ticket:${ticket.applicantUid}:${ticket.category}`;
  const ticketRate = checkRateLimit(rateKey, 5, 60000);
  if (!ticketRate.allowed) {
    throw new ServiceRequestError(
      "rate_limited",
      "Has enviado demasiados mensajes en poco tiempo. Espera antes de crear otro ticket.",
      { applicantUid: ticket.applicantUid, category: ticket.category },
    );
  }

  try {
    await setDoc(
      doc(db, "service_tickets", ticketId),
      stripUndefined({
        ...ticket,
        id: ticketId,
        ticketNumber,
        status: "abierto",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );
  } catch (error) {
    reportClientFailure("createServiceTicket/write", error, { category: "DATABASE", resource: ticketId });
    throw error;
  }

  return ticketId;
}

/**
 * Obtiene los tickets de un usuario ordenados del más reciente al más antiguo.
 */
export async function getUserTickets(db: Firestore, uid: string): Promise<ServiceTicket[]> {
  try {
    const q = query(collection(db, "service_tickets"), where("applicantUid", "==", uid), orderBy("createdAt", "desc"));
    const snapshot = await getDocs(q);
    return snapshot.docs.map((d) => ({ id: d.id, ...d.data() }) as ServiceTicket);
  } catch (error) {
    reportClientFailure("getUserTickets/read", error, { category: "DATABASE" });
    throw error;
  }
}

/**
 * Obtiene todos los tickets (para admin/manager).
 */
export async function getAllTickets(db: Firestore): Promise<ServiceTicket[]> {
  try {
    const q = query(collection(db, "service_tickets"), orderBy("createdAt", "desc"));
    const snapshot = await getDocs(q);
    return snapshot.docs.map((d) => ({ id: d.id, ...d.data() }) as ServiceTicket);
  } catch (error) {
    reportClientFailure("getAllTickets/read", error, { category: "DATABASE" });
    throw error;
  }
}

/**
 * Responde a un ticket (solo admin/manager).
 * @throws {ServiceRequestError} `ticket_not_found`
 */
export async function respondToTicket(
  db: Firestore,
  ticketId: string,
  adminUid: string,
  adminResponse: string,
  status: TicketStatus = "respondido",
): Promise<void> {
  const cleanResponse = sanitizeText(adminResponse, 2000);
  if (!cleanResponse) {
    throw new ServiceRequestError("missing_evidence", "La respuesta no puede estar vacía.", { ticketId });
  }

  const ticketRef = doc(db, "service_tickets", ticketId);
  const snap = await getDoc(ticketRef);
  if (!snap.exists()) {
    throw new ServiceRequestError("ticket_not_found", "El ticket no existe.", { ticketId });
  }

  const now = new Date().toISOString();
  await updateDoc(ticketRef, {
    adminResponse: cleanResponse,
    adminResponseAt: now,
    adminUid,
    status,
    updatedAt: serverTimestamp(),
  });
}

/**
 * Cambia el estado de un ticket (admin/manager).
 */
export async function updateTicketStatus(
  db: Firestore,
  ticketId: string,
  status: TicketStatus,
  adminUid?: string,
): Promise<void> {
  const ticketRef = doc(db, "service_tickets", ticketId);
  const updates: Record<string, unknown> = {
    status,
    updatedAt: serverTimestamp(),
  };
  if (adminUid) updates["adminUid"] = adminUid;
  if (status === "cerrado" || status === "rechazado") {
    updates["closedAt"] = serverTimestamp();
  }
  await updateDoc(ticketRef, updates);
}
