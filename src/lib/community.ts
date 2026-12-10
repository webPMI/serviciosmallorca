// =============================================================================
// Community, Reviews & Forum Operations — Servicios Mallorca
// =============================================================================

import {
  collection,
  doc,
  addDoc,
  getDocs,
  getDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  limit,
  startAfter,
  serverTimestamp,
  arrayUnion,
  arrayRemove,
  increment,
  type DocumentSnapshot,
  type QueryConstraint,
} from "firebase/firestore";
import { db } from "./firebase.ts";
import { reportClientFailure } from "./clientTelemetry";
import { checkRateLimit } from "./managerSecurityEngine";
import { isForumWritableCategory, isAvatarUrl, type ForumWritableCategory } from "./forumUi";

// -----------------------------------------------------------------------------
// Interfaces & Types
// -----------------------------------------------------------------------------

export interface ServiceReview {
  id: string;
  serviceId: string;
  authorUid: string;
  authorName: string;
  authorAvatar?: string;
  rating: number; // 1 to 5
  comment: string;
  createdAt: string;
  helpfulCount: number;
  helpfulUsers: string[];
}

/** Categoría persistible en Firestore (sin el pseudo-filtro "todas"). */
export type ForumCategory = ForumWritableCategory;

/** Categoría seleccionable en la UI: categorías reales + filtro "todas". */
export type ForumCategoryFilter = ForumCategory | "todas";

export interface ForumTopic {
  id: string;
  slug: string;
  title: string;
  content: string;
  category: ForumCategory;
  authorUid: string;
  authorName: string;
  authorAvatar?: string;
  createdAt: string;
  repliesCount: number;
  likesCount: number;
  likedUsers: string[];
}

export interface ForumReply {
  id: string;
  topicId: string;
  content: string;
  authorUid: string;
  authorName: string;
  authorAvatar?: string;
  createdAt: string;
  likesCount: number;
  likedUsers: string[];
}

// -----------------------------------------------------------------------------
// Service Reviews Logic
// -----------------------------------------------------------------------------

export async function getServiceReviews(serviceId: string): Promise<ServiceReview[]> {
  try {
    const q = query(collection(db, "reviews"), where("serviceId", "==", serviceId), limit(50));
    const snap = await getDocs(q);
    const reviews = snap.docs.map((docSnap) => {
      const data = docSnap.data();
      let createdStr = new Date().toISOString();
      let createdTime = Date.now();
      if (data.createdAt && typeof data.createdAt.toDate === "function") {
        const d = data.createdAt.toDate();
        createdStr = d.toISOString();
        createdTime = d.getTime();
      } else if (typeof data.createdAt === "string") {
        createdStr = data.createdAt;
        const parsed = new Date(data.createdAt).getTime();
        createdTime = isNaN(parsed) ? 0 : parsed;
      }
      return {
        id: docSnap.id,
        serviceId: data.serviceId || serviceId,
        authorUid: data.authorUid || "",
        authorName: data.authorName || "Usuario",
        authorAvatar: data.authorAvatar || "👤",
        rating: typeof data.rating === "number" ? data.rating : 5,
        comment: data.comment || "",
        createdAt: createdStr,
        _createdTime: createdTime,
        helpfulCount: typeof data.helpfulCount === "number" ? data.helpfulCount : 0,
        helpfulUsers: Array.isArray(data.helpfulUsers) ? data.helpfulUsers : [],
      };
    });

    // In-memory sort by createdAt descending to never require a composite index
    return reviews.sort((a, b) => b._createdTime - a._createdTime);
  } catch (err) {
    reportClientFailure("reviews:getServiceReviews", err, { resource: serviceId });
    return [];
  }
}

export async function addServiceReview(params: {
  serviceId: string;
  authorUid: string;
  authorName: string;
  authorAvatar?: string;
  rating: number;
  comment: string;
}): Promise<string> {
  const reviewsCol = collection(db, "reviews");
  const docRef = await addDoc(reviewsCol, {
    serviceId: params.serviceId,
    authorUid: params.authorUid,
    authorName: params.authorName,
    authorAvatar: params.authorAvatar || "👤",
    rating: Math.min(5, Math.max(1, params.rating)),
    comment: params.comment.trim(),
    helpfulCount: 0,
    helpfulUsers: [],
    createdAt: serverTimestamp(),
  });
  return docRef.id;
}

export async function toggleReviewHelpful(reviewId: string, userUid: string): Promise<boolean> {
  const ref = doc(db, "reviews", reviewId);
  const snap = await getDoc(ref);
  const exists = typeof snap.exists === "function" ? snap.exists() : Boolean(snap.exists);
  if (!exists) return false;

  const data = snap.data() || {};
  const helpfulUsers: string[] = Array.isArray(data.helpfulUsers) ? data.helpfulUsers : [];
  const hasVoted = helpfulUsers.includes(userUid);

  if (hasVoted) {
    await updateDoc(ref, {
      helpfulUsers: arrayRemove(userUid),
      helpfulCount: increment(-1),
    });
    return false;
  }
  await updateDoc(ref, {
    helpfulUsers: arrayUnion(userUid),
    helpfulCount: increment(1),
  });
  return true;
}

// -----------------------------------------------------------------------------
// Forum Topics, Replies & Reports Logic
// -----------------------------------------------------------------------------

/** Límites alineados con firestore.rules (forum_topics / forum_replies / forum_reports). */
export const FORUM_LIMITS = {
  topicTitleMax: 150,
  topicTitleMin: 5,
  topicContentMax: 10000,
  topicContentMin: 15,
  replyContentMax: 5000,
  replyContentMin: 1,
  authorNameMax: 80,
  authorAvatarMax: 1000,
  targetIdMax: 100,
  reportDetailsMax: 1000,
} as const;

const FORUM_TOPIC_PAGE_SIZE = 25;
const FORUM_REPLY_LIMIT = 200;

export const FORUM_REPORT_REASONS = ["spam", "offensive", "misinformation", "other"] as const;
export type ForumReportReason = (typeof FORUM_REPORT_REASONS)[number];

export type ForumErrorCode =
  "rate_limited" | "invalid_category" | "empty_content" | "content_too_long" | "not_found" | "permission_denied";

/**
 * Error tipado del foro. La UI lo traduce a strings i18n y la telemetría
 * registra el intento (GR-15, nivel SECURITY para rate-limits).
 */
export class ForumRequestError extends Error {
  constructor(
    public readonly code: ForumErrorCode,
    message?: string,
    public readonly metadata?: Record<string, unknown>,
  ) {
    super(message ?? code);
    this.name = "ForumRequestError";
    reportClientFailure(`forum:${code}`, this, {
      level: code === "rate_limited" || code === "permission_denied" ? "SECURITY" : "WARN",
      category: "DATABASE",
      metadata,
    });
  }
}

function generateSlug(title: string): string {
  const base = title
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  const randomSuffix = Math.random().toString(36).substring(2, 6);
  return `${base}-${randomSuffix}`;
}

function enforceForumRateLimit(key: string, maxRequests: number, windowMs: number): void {
  const res = checkRateLimit(key, maxRequests, windowMs);
  if (!res.allowed) {
    throw new ForumRequestError("rate_limited", `rate_limited:${key}`, { resetMs: res.resetMs });
  }
}

/** Valida longitud exigida por las rules; lanza ForumRequestError si no cumple. */
function requireText(value: string, min: number, max: number, context: string): string {
  const text = (value ?? "").trim();
  if (text.length < min) throw new ForumRequestError("empty_content", `${context}:too_short`);
  if (text.length > max) {
    throw new ForumRequestError("content_too_long", `${context}:too_long`, { length: text.length });
  }
  return text;
}

/** Normaliza el avatar: URL https válida o emoji corto; cualquier otra cosa → 🌴. */
function normalizeAvatar(avatar: string | undefined | null, fallback = "🌴"): string {
  const value = (avatar ?? "").trim();
  if (isAvatarUrl(value) && value.length <= FORUM_LIMITS.authorAvatarMax) return value;
  if (value && !isAvatarUrl(value) && value.length <= 16) return value;
  return fallback;
}

function normalizeAuthorName(name: string | undefined | null, fallback: string): string {
  const value = (name ?? "").trim();
  if (!value) return fallback;
  return value.slice(0, FORUM_LIMITS.authorNameMax);
}

function mapTopicDoc(docSnap: { id: string; data: () => Record<string, unknown> | undefined }): ForumTopic {
  const data = docSnap.data() || {};
  let createdStr = new Date().toISOString();
  const rawCreated = data.createdAt as { toDate?: () => Date } | string | undefined;
  if (rawCreated && typeof rawCreated === "object" && typeof rawCreated.toDate === "function") {
    createdStr = rawCreated.toDate().toISOString();
  } else if (typeof rawCreated === "string") {
    createdStr = rawCreated;
  }
  return {
    id: docSnap.id,
    slug: typeof data.slug === "string" && data.slug ? data.slug : docSnap.id,
    title: typeof data.title === "string" ? data.title : "",
    content: typeof data.content === "string" ? data.content : "",
    category: isForumWritableCategory(data.category) ? data.category : "preguntas",
    authorUid: typeof data.authorUid === "string" ? data.authorUid : "",
    authorName: typeof data.authorName === "string" && data.authorName ? data.authorName : "Vecino de Mallorca",
    authorAvatar: typeof data.authorAvatar === "string" && data.authorAvatar ? data.authorAvatar : "🌴",
    createdAt: createdStr,
    repliesCount: typeof data.repliesCount === "number" ? data.repliesCount : 0,
    likesCount: typeof data.likesCount === "number" ? data.likesCount : 0,
    likedUsers: Array.isArray(data.likedUsers) ? (data.likedUsers as string[]) : [],
  };
}

export interface ForumTopicsPage {
  topics: ForumTopic[];
  /** Cursor para la siguiente página (null si la página viene vacía). */
  lastDoc: DocumentSnapshot | null;
  hasMore: boolean;
}

/**
 * Página de temas del foro ordenada por createdAt desc.
 * `category` undefined | "todas" devuelve todo el foro.
 * Requiere índice compuesto (category ASC, createdAt DESC) al filtrar — ver
 * firestore.indexes.json.
 */
export async function getForumTopicsPage(
  category?: ForumCategoryFilter,
  opts: { cursor?: DocumentSnapshot | null; pageSize?: number } = {},
): Promise<ForumTopicsPage> {
  const pageSize = opts.pageSize ?? FORUM_TOPIC_PAGE_SIZE;
  const constraints: QueryConstraint[] = [orderBy("createdAt", "desc"), limit(pageSize)];
  if (category && category !== "todas") {
    constraints.unshift(where("category", "==", category));
  }
  if (opts.cursor) {
    constraints.push(startAfter(opts.cursor));
  }
  const q = query(collection(db, "forum_topics"), ...constraints);
  const snap = await getDocs(q);
  const topics = snap.docs.map((d) => mapTopicDoc(d));
  const lastDoc = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
  return { topics, lastDoc, hasMore: snap.docs.length === pageSize };
}

/** Compatibilidad: primera página de temas como array plano. */
export async function getForumTopics(category?: ForumCategoryFilter): Promise<ForumTopic[]> {
  try {
    const page = await getForumTopicsPage(category);
    return page.topics;
  } catch (err) {
    reportClientFailure("forum:getTopics", err, { resource: category ?? "todas" });
    return [];
  }
}

export async function getForumTopicBySlug(slug: string): Promise<ForumTopic | null> {
  try {
    const q = query(collection(db, "forum_topics"), where("slug", "==", slug), limit(1));
    const snap = await getDocs(q);
    if (snap.empty) {
      // Fallback: try by document ID
      const directSnap = await getDoc(doc(db, "forum_topics", slug));
      const directExists = typeof directSnap.exists === "function" ? directSnap.exists() : Boolean(directSnap.exists);
      if (!directExists) return null;
      return mapTopicDoc(directSnap);
    }
    return mapTopicDoc(snap.docs[0]);
  } catch (err) {
    reportClientFailure("forum:getTopicBySlug", err, { resource: slug });
    return null;
  }
}

export async function createForumTopic(params: {
  title: string;
  content: string;
  category?: ForumCategoryFilter;
  authorUid: string;
  authorName: string;
  authorAvatar?: string;
}): Promise<{ id: string; slug: string }> {
  enforceForumRateLimit(`forum:topic:${params.authorUid}`, 5, 60 * 60 * 1000);

  const title = requireText(params.title, FORUM_LIMITS.topicTitleMin, FORUM_LIMITS.topicTitleMax, "topic_title");
  const content = requireText(
    params.content,
    FORUM_LIMITS.topicContentMin,
    FORUM_LIMITS.topicContentMax,
    "topic_content",
  );
  const category: ForumCategory = isForumWritableCategory(params.category) ? params.category : "preguntas";
  const slug = generateSlug(title);

  const docRef = await addDoc(collection(db, "forum_topics"), {
    slug,
    title,
    content,
    category,
    authorUid: params.authorUid,
    authorName: normalizeAuthorName(params.authorName, "Vecino de Mallorca"),
    authorAvatar: normalizeAvatar(params.authorAvatar),
    createdAt: serverTimestamp(),
    repliesCount: 0,
    likesCount: 0,
    likedUsers: [],
  });
  return { id: docRef.id, slug };
}

/** Campos editables por el autor de un tema (espejo de las rules). */
export interface ForumTopicEdit {
  title?: string;
  content?: string;
  category?: ForumCategory;
}

export async function updateForumTopic(topicId: string, edit: ForumTopicEdit): Promise<void> {
  enforceForumRateLimit(`forum:edit:${topicId}`, 30, 60 * 60 * 1000);
  const payload: Record<string, unknown> = {};
  if (edit.title !== undefined) {
    payload.title = requireText(edit.title, FORUM_LIMITS.topicTitleMin, FORUM_LIMITS.topicTitleMax, "topic_title");
  }
  if (edit.content !== undefined) {
    payload.content = requireText(
      edit.content,
      FORUM_LIMITS.topicContentMin,
      FORUM_LIMITS.topicContentMax,
      "topic_content",
    );
  }
  if (edit.category !== undefined) {
    if (!isForumWritableCategory(edit.category)) {
      throw new ForumRequestError("invalid_category", `invalid_category:${edit.category}`);
    }
    payload.category = edit.category;
  }
  if (Object.keys(payload).length === 0) return;
  await updateDoc(doc(db, "forum_topics", topicId), payload);
}

export async function deleteForumTopic(topicId: string): Promise<void> {
  await deleteDoc(doc(db, "forum_topics", topicId));
}

/**
 * Toggle de like. Las rules garantizan que solo se añade/quita el uid del
 * solicitante y que likesCount == likedUsers.size() en todo momento.
 */
export async function toggleTopicLike(topicId: string, userUid: string): Promise<boolean> {
  const ref = doc(db, "forum_topics", topicId);
  const snap = await getDoc(ref);
  const exists = typeof snap.exists === "function" ? snap.exists() : Boolean(snap.exists);
  if (!exists) return false;

  const data = snap.data() || {};
  const likedUsers: string[] = Array.isArray(data.likedUsers) ? data.likedUsers : [];
  const hasLiked = likedUsers.includes(userUid);

  if (hasLiked) {
    await updateDoc(ref, {
      likedUsers: arrayRemove(userUid),
      likesCount: increment(-1),
    });
    return false;
  }
  await updateDoc(ref, {
    likedUsers: arrayUnion(userUid),
    likesCount: increment(1),
  });
  return true;
}

export async function getForumReplies(topicId: string): Promise<ForumReply[]> {
  try {
    // orderBy + índice compuesto (topicId ASC, createdAt ASC) en firestore.indexes.json
    const q = query(
      collection(db, "forum_replies"),
      where("topicId", "==", topicId),
      orderBy("createdAt", "asc"),
      limit(FORUM_REPLY_LIMIT),
    );
    const snap = await getDocs(q);
    const replies = snap.docs.map((docSnap) => {
      const data = docSnap.data();
      let createdStr = new Date().toISOString();
      let createdTime = Date.now();
      const rawCreated = data.createdAt as { toDate?: () => Date } | string | undefined;
      if (rawCreated && typeof rawCreated === "object" && typeof rawCreated.toDate === "function") {
        const d = rawCreated.toDate();
        createdStr = d.toISOString();
        createdTime = d.getTime();
      } else if (typeof rawCreated === "string") {
        createdStr = rawCreated;
        const parsed = new Date(data.createdAt).getTime();
        createdTime = isNaN(parsed) ? 0 : parsed;
      }
      return {
        id: docSnap.id,
        topicId: data.topicId || topicId,
        content: data.content || "",
        authorUid: data.authorUid || "",
        authorName: data.authorName || "Vecino",
        authorAvatar: data.authorAvatar || "💬",
        createdAt: createdStr,
        _createdTime: createdTime,
        likesCount: typeof data.likesCount === "number" ? data.likesCount : 0,
        likedUsers: Array.isArray(data.likedUsers) ? data.likedUsers : [],
      };
    });

    return replies.sort((a, b) => a._createdTime - b._createdTime);
  } catch (err) {
    reportClientFailure("forum:getReplies", err, { resource: topicId });
    return [];
  }
}

export async function addForumReply(params: {
  topicId: string;
  content: string;
  authorUid: string;
  authorName: string;
  authorAvatar?: string;
}): Promise<string> {
  enforceForumRateLimit(`forum:reply:${params.authorUid}`, 30, 60 * 60 * 1000);

  const content = requireText(params.content, FORUM_LIMITS.replyContentMin, FORUM_LIMITS.replyContentMax, "reply");
  const topicId = params.topicId.trim().slice(0, FORUM_LIMITS.targetIdMax);
  if (!topicId) throw new ForumRequestError("not_found", "reply:missing_topic");

  const docRef = await addDoc(collection(db, "forum_replies"), {
    topicId,
    content,
    authorUid: params.authorUid,
    authorName: normalizeAuthorName(params.authorName, "Vecino de Mallorca"),
    authorAvatar: normalizeAvatar(params.authorAvatar, "💬"),
    createdAt: serverTimestamp(),
    likesCount: 0,
    likedUsers: [],
  });

  // Increment replies counter on topic (las rules solo admiten transiciones ±1)
  try {
    const topicRef = doc(db, "forum_topics", topicId);
    await updateDoc(topicRef, {
      repliesCount: increment(1),
    });
  } catch (err) {
    reportClientFailure("forum:replyCountIncrement", err, { resource: topicId, level: "WARN" });
  }

  return docRef.id;
}

export async function toggleReplyLike(replyId: string, userUid: string): Promise<boolean> {
  const ref = doc(db, "forum_replies", replyId);
  const snap = await getDoc(ref);
  const exists = typeof snap.exists === "function" ? snap.exists() : Boolean(snap.exists);
  if (!exists) return false;

  const data = snap.data() || {};
  const likedUsers: string[] = Array.isArray(data.likedUsers) ? data.likedUsers : [];
  const hasLiked = likedUsers.includes(userUid);

  if (hasLiked) {
    await updateDoc(ref, {
      likedUsers: arrayRemove(userUid),
      likesCount: increment(-1),
    });
    return false;
  }
  await updateDoc(ref, {
    likedUsers: arrayUnion(userUid),
    likesCount: increment(1),
  });
  return true;
}

export async function updateForumReply(replyId: string, content: string): Promise<void> {
  enforceForumRateLimit(`forum:edit:${replyId}`, 30, 60 * 60 * 1000);
  const clean = requireText(content, FORUM_LIMITS.replyContentMin, FORUM_LIMITS.replyContentMax, "reply");
  await updateDoc(doc(db, "forum_replies", replyId), { content: clean });
}

export async function deleteForumReply(replyId: string, topicId?: string): Promise<void> {
  await deleteDoc(doc(db, "forum_replies", replyId));
  // Mantener el contador coherente (las rules admiten decrementos de 1)
  if (topicId) {
    try {
      await updateDoc(doc(db, "forum_topics", topicId), { repliesCount: increment(-1) });
    } catch (err) {
      reportClientFailure("forum:replyCountDecrement", err, { resource: topicId, level: "WARN" });
    }
  }
}

/**
 * Borrado de una respuesta por moderación (admin). Resuelve el topicId
 * padre leyendo el documento para mantener repliesCount coherente.
 */
export async function deleteForumReplyAsAdmin(replyId: string): Promise<void> {
  const ref = doc(db, "forum_replies", replyId);
  const snap = await getDoc(ref);
  const exists = typeof snap.exists === "function" ? snap.exists() : Boolean(snap.exists);
  if (!exists) return;
  const data = snap.data() || {};
  const topicId = typeof data.topicId === "string" ? data.topicId : undefined;
  await deleteForumReply(replyId, topicId);
}

// -----------------------------------------------------------------------------
// Forum Reports (moderación ciudadana)
// -----------------------------------------------------------------------------

export interface ForumReport {
  id: string;
  topicId?: string;
  replyId?: string;
  reason: ForumReportReason;
  details?: string;
  reporterUid: string;
  reporterName: string;
  status: "pending" | "approved" | "rejected" | "processed";
  createdAt: string;
}

export async function createForumReport(params: {
  topicId?: string;
  replyId?: string;
  reason: ForumReportReason;
  details?: string;
  reporterUid: string;
  reporterName: string;
}): Promise<string> {
  enforceForumRateLimit(`forum:report:${params.reporterUid}`, 10, 60 * 60 * 1000);

  if (!FORUM_REPORT_REASONS.includes(params.reason)) {
    throw new ForumRequestError("invalid_category", `invalid_report_reason:${params.reason}`);
  }
  if (!params.topicId && !params.replyId) {
    throw new ForumRequestError("not_found", "report:missing_target");
  }

  const details = (params.details ?? "").trim();
  if (details.length > FORUM_LIMITS.reportDetailsMax) {
    throw new ForumRequestError("content_too_long", "report_details:too_long");
  }

  const payload: Record<string, unknown> = {
    reason: params.reason,
    reporterUid: params.reporterUid,
    reporterName: normalizeAuthorName(params.reporterName, "Vecino de Mallorca"),
    status: "pending",
    createdAt: serverTimestamp(),
  };
  if (params.topicId) payload.topicId = params.topicId.slice(0, FORUM_LIMITS.targetIdMax);
  if (params.replyId) payload.replyId = params.replyId.slice(0, FORUM_LIMITS.targetIdMax);
  if (details) payload.details = details;

  const docRef = await addDoc(collection(db, "forum_reports"), payload);
  return docRef.id;
}

export async function getAllForumReports(): Promise<ForumReport[]> {
  try {
    const q = query(collection(db, "forum_reports"), orderBy("createdAt", "desc"), limit(200));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data() || {};
      let createdStr = new Date().toISOString();
      const rawCreated = data.createdAt as { toDate?: () => Date } | string | undefined;
      if (rawCreated && typeof rawCreated === "object" && typeof rawCreated.toDate === "function") {
        createdStr = rawCreated.toDate().toISOString();
      } else if (typeof rawCreated === "string") {
        createdStr = rawCreated;
      }
      return {
        id: d.id,
        topicId: typeof data.topicId === "string" ? data.topicId : undefined,
        replyId: typeof data.replyId === "string" ? data.replyId : undefined,
        reason: (FORUM_REPORT_REASONS as readonly string[]).includes(data.reason)
          ? (data.reason as ForumReportReason)
          : "other",
        details: typeof data.details === "string" ? data.details : undefined,
        reporterUid: typeof data.reporterUid === "string" ? data.reporterUid : "",
        reporterName: typeof data.reporterName === "string" ? data.reporterName : "Vecino",
        status: ["pending", "approved", "rejected", "processed"].includes(data.status)
          ? (data.status as ForumReport["status"])
          : "pending",
        createdAt: createdStr,
      };
    });
  } catch (err) {
    reportClientFailure("forum:getReports", err);
    return [];
  }
}

export async function updateForumReportStatus(reportId: string, status: ForumReport["status"]): Promise<void> {
  await updateDoc(doc(db, "forum_reports", reportId), { status });
}
