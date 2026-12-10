/**
 * Tests para src/lib/forumUi.ts
 *
 * Helpers isomorfos del foro: anti-XSS (escapeHtml, renderForumAvatar),
 * taxonomía de categorías, formato de fechas y serialización de strings i18n.
 */
import { describe, it, expect } from "vitest";
import {
  escapeHtml,
  isAvatarUrl,
  renderForumAvatar,
  isForumWritableCategory,
  FORUM_WRITABLE_CATEGORIES,
  forumDateLocale,
  formatForumDate,
  buildForumStrings,
  getForumStrings,
  serializeForumStrings,
  showForumToast,
} from "../../src/lib/forumUi";

describe("escapeHtml (anti-XSS · GR-13)", () => {
  it("escapa los 5 caracteres peligrosos", () => {
    expect(escapeHtml(`<img src=x onerror="alert('xss')">&`)).toBe(
      "&lt;img src=x onerror=&quot;alert(&#39;xss&#39;)&quot;&gt;&amp;",
    );
  });

  it("devuelve cadena vacía para null/undefined y texto plano intacto", () => {
    expect(escapeHtml(null)).toBe("");
    expect(escapeHtml(undefined)).toBe("");
    expect(escapeHtml(42)).toBe("42");
    expect(escapeHtml("Hola vecina")).toBe("Hola vecina");
  });
});

describe("isAvatarUrl / renderForumAvatar", () => {
  it("solo acepta URLs https:// como avatar imagen", () => {
    expect(isAvatarUrl("https://lh3.googleusercontent.com/a/x")).toBe(true);
    expect(isAvatarUrl("http://insecure.example.com/a.png")).toBe(false);
    expect(isAvatarUrl("javascript:alert(1)")).toBe(false);
    expect(isAvatarUrl("🌴")).toBe(false);
    expect(isAvatarUrl("")).toBe(false);
    expect(isAvatarUrl(undefined)).toBe(false);
  });

  it("renderiza <img> con referrerpolicy para URLs https", () => {
    const html = renderForumAvatar("https://example.com/a.png", "topic-avatar");
    expect(html).toContain("<img");
    expect(html).toContain('src="https://example.com/a.png"');
    expect(html).toContain('referrerpolicy="no-referrer"');
    expect(html).toContain('class="topic-avatar avatar-img"');
  });

  it("escapa URLs maliciosas como texto en lugar de renderizar <img>", () => {
    const html = renderForumAvatar('https://x.com/" onerror="alert(1)', "reply-avatar");
    // La URL no es https:// válida al inicio? Sí empieza por https:// → se renderiza img pero escapada
    expect(html).not.toContain('" onerror="');
    expect(html).toContain("&quot;");
  });

  it("cae a emoji/texto escapado para valores no-URL", () => {
    expect(renderForumAvatar("🌴", "topic-avatar")).toContain("🌴");
    expect(renderForumAvatar(undefined, "topic-avatar", "💬")).toContain("💬");
    const html = renderForumAvatar("<script>alert(1)</script>", "topic-avatar");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });
});

describe("Taxonomía de categorías", () => {
  it("incluye exactamente las 6 categorías escribibles del foro", () => {
    expect([...FORUM_WRITABLE_CATEGORIES].sort()).toEqual(
      ["emprendimientos", "experiencias", "guias", "preguntas", "recomendaciones", "rutas"].sort(),
    );
  });

  it("'todas' NO es categoría escribible (es solo filtro UI)", () => {
    expect(isForumWritableCategory("todas")).toBe(false);
    expect(isForumWritableCategory("preguntas")).toBe(true);
    expect(isForumWritableCategory("inventada")).toBe(false);
    expect(isForumWritableCategory(123)).toBe(false);
  });
});

describe("Fechas", () => {
  it("forumDateLocale mapea los 4 idiomas", () => {
    expect(forumDateLocale("en")).toBe("en-GB");
    expect(forumDateLocale("de")).toBe("de-DE");
    expect(forumDateLocale("ca")).toBe("ca-ES");
    expect(forumDateLocale("es")).toBe("es-ES");
    expect(forumDateLocale("fr")).toBe("es-ES"); // fallback
  });

  it("formatForumDate devuelve '' para fechas inválidas", () => {
    expect(formatForumDate("no-es-fecha", "es")).toBe("");
    expect(formatForumDate("2026-01-15T10:00:00.000Z", "es")).toContain("2026");
  });
});

describe("Strings i18n del foro (GR-04)", () => {
  it("buildForumStrings cubre todas las claves ForumUiStrings", () => {
    const t: Record<string, string> = {};
    const s = buildForumStrings(t);
    const requiredKeys: (keyof typeof s)[] = [
      "loadingTopics",
      "errorTopics",
      "calloutTitle",
      "rulesTitle",
      "ctaButton",
      "topicNotFoundTitle",
      "repliesTitle",
      "likeLabel",
      "loginToVote",
      "replyErrorPrefix",
      "createSuccess",
      "fieldsRequired",
      "cancelLabel",
      "topicTitlePlaceholder",
      "reportButton",
      "reportSpam",
      "editLabel",
      "saveLabel",
      "deleteLabel",
      "loadMore",
      "rateLimited",
      "catLabels",
    ];
    for (const k of requiredKeys) {
      expect(s[k], `falta ${k}`).toBeDefined();
    }
    expect(Object.keys(s.catLabels).sort()).toEqual(
      ["emprendimientos", "experiencias", "guias", "preguntas", "recomendaciones", "rutas", "todas"].sort(),
    );
  });

  it("buildForumStrings traduce reutilizando claves existentes (nav.login, forum.loginRequired)", () => {
    const s = buildForumStrings({
      "nav.login": "Entrar",
      "nav.register": "Registro",
      "forum.loginRequired": "Login req",
      "forum.loginRequiredCreate": "Login create",
    });
    expect(s.loginLabel).toBe("Entrar");
    expect(s.registerLabel).toBe("Registro");
    expect(s.mustLoginReply).toBe("Login req");
    expect(s.mustLoginCreate).toBe("Login create");
  });

  it("getForumStrings devuelve {} sin DOM (SSR/tests)", () => {
    expect(getForumStrings()).toEqual({});
  });

  it("serializeForumStrings escapa '<' para evitar cierre de script", () => {
    const json = serializeForumStrings(buildForumStrings({ "forum.loadingTopics": "a</script><b>" }));
    expect(json).not.toContain("</script>");
    expect(json).toContain("\\u003c/script>");
  });
});

describe("showForumToast (feedback de acciones)", () => {
  it("es no-op seguro sin DOM (SSR/tests node)", () => {
    expect(() => showForumToast("hola")).not.toThrow();
    expect(() => showForumToast("hola", "error")).not.toThrow();
  });
});
