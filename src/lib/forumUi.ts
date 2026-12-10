/**
 * forumUi.ts
 *
 * Helpers isomorfos (cliente + SSR) de la sección Comunidad:
 *  - escapeHtml / renderForumAvatar: anti-XSS al pintar contenido de usuario (GR-13).
 *  - forumDateLocale / formatForumDate: formato de fechas por idioma.
 *  - FORUM_WRITABLE_CATEGORIES: categorías persistibles (sin el pseudo-filtro "todas").
 *  - ForumUiStrings + buildForumStrings/getForumStrings: paso de cadenas i18n al
 *    bundle cliente mediante un <script type="application/json"> (GR-04).
 */

// -----------------------------------------------------------------------------
// Categorías
// -----------------------------------------------------------------------------

/** Categorías que se pueden persistir en Firestore ("todas" es solo filtro UI). */
export const FORUM_WRITABLE_CATEGORIES = [
  "recomendaciones",
  "preguntas",
  "experiencias",
  "guias",
  "emprendimientos",
  "rutas",
] as const;

export type ForumWritableCategory = (typeof FORUM_WRITABLE_CATEGORIES)[number];

export type ForumCategoryFilter = ForumWritableCategory | "todas";

export function isForumWritableCategory(value: unknown): value is ForumWritableCategory {
  return typeof value === "string" && (FORUM_WRITABLE_CATEGORIES as readonly string[]).includes(value);
}

// -----------------------------------------------------------------------------
// Anti-XSS (GR-13)
// -----------------------------------------------------------------------------

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** Escapa texto de usuario antes de insertarlo en innerHTML. */
export function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value).replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch] ?? ch);
}

/**
 * Detecta si un authorAvatar es una URL https externa (p. ej. photoURL de Firebase)
 * o un emoji/identificador corto. Solo se aceptan URLs https:// (anti tracking/js).
 */
export function isAvatarUrl(value: string | undefined | null): boolean {
  return typeof value === "string" && /^https:\/\//i.test(value);
}

/**
 * Renderiza el avatar del autor: <img> si es URL https, emoji/texto escapado si no.
 * `cssClass` aporta tamaño/borde-radius según el contexto (topic-avatar, reply-avatar…).
 */
export function renderForumAvatar(avatar: string | undefined | null, cssClass: string, fallback = "🌴"): string {
  const value = (avatar ?? "").trim();
  if (isAvatarUrl(value)) {
    const safeUrl = escapeHtml(value);
    return `<img class="${escapeHtml(cssClass)} avatar-img" src="${safeUrl}" alt="" loading="lazy" referrerpolicy="no-referrer" />`;
  }
  const emoji = value || fallback;
  // Si el "avatar" es una URL no-https o cualquier texto largo, se muestra escapado.
  return `<span class="${escapeHtml(cssClass)} avatar-emoji" aria-hidden="true">${escapeHtml(emoji.slice(0, 16))}</span>`;
}

// -----------------------------------------------------------------------------
// Fechas
// -----------------------------------------------------------------------------

export function forumDateLocale(locale: string): string {
  switch (locale) {
    case "en":
      return "en-GB";
    case "de":
      return "de-DE";
    case "ca":
      return "ca-ES";
    default:
      return "es-ES";
  }
}

export function formatForumDate(iso: string, locale: string, opts: Intl.DateTimeFormatOptions = {}): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleDateString(forumDateLocale(locale), opts);
}

// -----------------------------------------------------------------------------
// Strings i18n para el bundle cliente (GR-04)
// -----------------------------------------------------------------------------

/**
 * Cadenas que necesitan los scripts cliente del foro. Se construyen en el frontmatter
 * con `buildForumStrings(translations)` y se inyectan en la página como JSON.
 */
export interface ForumUiStrings {
  loadingTopics: string;
  loadingTopic: string;
  loadingReplies: string;
  emptyTopics: string;
  emptyTopicsCta: string;
  errorTopics: string;
  errorTopic: string;
  errorReplies: string;
  calloutTitle: string;
  calloutBody: string;
  calloutLink: string;
  rulesTitle: string;
  rulesItems: string[];
  ctaTitle: string;
  ctaDesc: string;
  ctaButton: string;
  topicNotFoundTitle: string;
  topicNotFoundDesc: string;
  backToForum: string;
  repliesTitle: string;
  repliesEmpty: string;
  likeLabel: string;
  loginToVote: string;
  loginToReply: string;
  replyErrorPrefix: string;
  mustLoginReply: string;
  createSuccess: string;
  createErrorPrefix: string;
  fieldsRequired: string;
  mustLoginCreate: string;
  cancelLabel: string;
  loginLabel: string;
  registerLabel: string;
  topicTitlePlaceholder: string;
  topicContentPlaceholder: string;
  contentTooLong: string;
  reportButton: string;
  reportSpam: string;
  reportOffensive: string;
  reportMisinformation: string;
  reportOther: string;
  reportDetailsPlaceholder: string;
  reportSubmit: string;
  reportThanks: string;
  reportCancel: string;
  reportError: string;
  editLabel: string;
  saveLabel: string;
  editTitleLabel: string;
  editContentLabel: string;
  editCategoryLabel: string;
  deleteLabel: string;
  deleteTopicConfirm: string;
  deleteReplyConfirm: string;
  loadMore: string;
  rateLimited: string;
  toastSaved: string;
  toastDeleted: string;
  /** Etiquetas i18n de categoría (forum.cat.*) indexadas por valor de categoría. */
  catLabels: Record<string, string>;
}

/** Construye el objeto de strings del foro a partir del mapa de traducciones. */
export function buildForumStrings(t: Record<string, string>): ForumUiStrings {
  const pick = (key: string): string => t[key] ?? key;
  return {
    loadingTopics: pick("forum.loadingTopics"),
    loadingTopic: pick("forum.loadingTopic"),
    loadingReplies: pick("forum.loadingReplies"),
    emptyTopics: pick("forum.noTopics"),
    emptyTopicsCta: pick("forum.emptyTopicsCta"),
    errorTopics: pick("forum.errorTopics"),
    errorTopic: pick("forum.errorTopic"),
    errorReplies: pick("forum.errorReplies"),
    calloutTitle: pick("forum.calloutTitle"),
    calloutBody: pick("forum.calloutBody"),
    calloutLink: pick("forum.calloutLink"),
    rulesTitle: pick("forum.rulesTitle"),
    rulesItems: [pick("forum.rulesItem1"), pick("forum.rulesItem2"), pick("forum.rulesItem3")],
    ctaTitle: pick("forum.ctaTitle"),
    ctaDesc: pick("forum.ctaDesc"),
    ctaButton: pick("forum.ctaButton"),
    topicNotFoundTitle: pick("forum.topicNotFoundTitle"),
    topicNotFoundDesc: pick("forum.topicNotFoundDesc"),
    backToForum: pick("forum.backToForum"),
    repliesTitle: pick("forum.repliesTitle"),
    repliesEmpty: pick("forum.repliesEmpty"),
    likeLabel: pick("forum.likeLabel"),
    loginToVote: pick("forum.loginToVote"),
    loginToReply: pick("forum.loginToReply"),
    replyErrorPrefix: pick("forum.replyErrorPrefix"),
    mustLoginReply: pick("forum.loginRequired"),
    createSuccess: pick("forum.createSuccess"),
    createErrorPrefix: pick("forum.createErrorPrefix"),
    fieldsRequired: pick("forum.fieldsRequired"),
    mustLoginCreate: pick("forum.loginRequiredCreate"),
    cancelLabel: pick("forum.cancelLabel"),
    loginLabel: pick("nav.login"),
    registerLabel: pick("nav.register"),
    topicTitlePlaceholder: pick("forum.topicTitlePlaceholder"),
    topicContentPlaceholder: pick("forum.topicContentPlaceholder"),
    contentTooLong: pick("forum.contentTooLong"),
    reportButton: pick("forum.reportButton"),
    reportSpam: pick("forum.reportSpam"),
    reportOffensive: pick("forum.reportOffensive"),
    reportMisinformation: pick("forum.reportMisinformation"),
    reportOther: pick("forum.reportOther"),
    reportDetailsPlaceholder: pick("forum.reportDetailsPlaceholder"),
    reportSubmit: pick("forum.reportSubmit"),
    reportThanks: pick("forum.reportThanks"),
    reportCancel: pick("forum.reportCancel"),
    reportError: pick("forum.reportError"),
    editLabel: pick("forum.editLabel"),
    saveLabel: pick("forum.saveLabel"),
    editTitleLabel: pick("forum.topicTitle"),
    editContentLabel: pick("forum.topicContent"),
    editCategoryLabel: pick("forum.topicCategory"),
    deleteLabel: pick("forum.deleteLabel"),
    deleteTopicConfirm: pick("forum.deleteTopicConfirm"),
    deleteReplyConfirm: pick("forum.deleteReplyConfirm"),
    loadMore: pick("forum.loadMore"),
    rateLimited: pick("forum.rateLimited"),
    toastSaved: pick("forum.toastSaved"),
    toastDeleted: pick("forum.toastDeleted"),
    catLabels: {
      todas: pick("forum.cat.todas"),
      recomendaciones: pick("forum.cat.recomendaciones"),
      preguntas: pick("forum.cat.preguntas"),
      experiencias: pick("forum.cat.experiencias"),
      guias: pick("forum.cat.guias"),
      emprendimientos: pick("forum.cat.emprendimientos"),
      rutas: pick("forum.cat.rutas"),
    },
  };
}

const STRINGS_ELEMENT_ID = "forum-ui-strings";

/** Lee en el cliente el JSON de strings inyectado por la página. */
export function getForumStrings(): ForumUiStrings {
  if (typeof document === "undefined") return {} as ForumUiStrings;
  const el = document.getElementById(STRINGS_ELEMENT_ID);
  if (!el?.textContent) return {} as ForumUiStrings;
  try {
    return JSON.parse(el.textContent) as ForumUiStrings;
  } catch (err) {
    console.error("[forumUi] No se pudo parsear forum-ui-strings:", err);
    return {} as ForumUiStrings;
  }
}

/** Serializa los strings para inyección segura en <script type="application/json">. */
export function serializeForumStrings(strings: ForumUiStrings): string {
  return JSON.stringify(strings).replace(/</g, "\\u003c");
}

// -----------------------------------------------------------------------------
// Toast de feedback (cliente)
// -----------------------------------------------------------------------------

let toastTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Muestra un toast efímero de feedback para acciones del foro
 * (guardar, eliminar, publicar). No-op en SSR.
 */
export function showForumToast(message: string, kind: "success" | "error" = "success"): void {
  if (typeof document === "undefined") return;
  let toast = document.getElementById("forum-toast");
  if (!toast) {
    toast = document.createElement("div");
    toast.id = "forum-toast";
    toast.setAttribute("role", "status");
    toast.setAttribute("aria-live", "polite");
    Object.assign(toast.style, {
      position: "fixed",
      bottom: "24px",
      left: "50%",
      transform: "translateX(-50%)",
      padding: "0.7rem 1.2rem",
      borderRadius: "var(--border-radius-full, 999px)",
      fontSize: "var(--font-size-sm, 0.875rem)",
      fontWeight: "700",
      zIndex: "9999",
      boxShadow: "var(--shadow-lg, 0 8px 24px rgba(0,0,0,0.25))",
      transition: "opacity 0.25s ease",
      pointerEvents: "none",
      maxWidth: "90vw",
      textAlign: "center",
    } as CSSStyleDeclaration);
    document.body.appendChild(toast);
  }
  toast.textContent = message;
  toast.style.background = kind === "success" ? "var(--color-success, #065f46)" : "var(--color-danger, #991b1b)";
  toast.style.color = "#fff";
  toast.style.opacity = "1";
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast!.style.opacity = "0";
  }, 3000);
}
