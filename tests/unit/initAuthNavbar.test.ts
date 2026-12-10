// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from "vitest";

const { subscribeMock, logoutMock, stateRef } = vi.hoisted(() => {
  const stateRef = {
    current: { user: null as any, role: "guest" as string, loading: false },
  };
  const listeners = new Set<(s: any) => void>();
  return {
    stateRef,
    subscribeMock: vi.fn((cb: (s: any) => void) => {
      listeners.add(cb);
      cb(stateRef.current);
      return () => listeners.delete(cb);
    }),
    logoutMock: vi.fn().mockResolvedValue(undefined),
  };
});

vi.mock("../../src/lib/authStore", () => ({
  authStore: {
    subscribe: subscribeMock,
    logout: logoutMock,
  },
}));

import { initAuthNavbar } from "../../src/lib/initAuthNavbar";

describe("initAuthNavbar", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    document.body.innerHTML = `
      <span id="user-nav-avatar">👤</span>
      <span id="user-nav-name"></span>
      <button id="user-logout-btn">Salir</button>
    `;
    stateRef.current = { user: null, role: "guest", loading: false };
    window.history.replaceState({}, "", "/en/profile");
  });

  it("muestra nombre y avatar HTTPS seguro cuando el usuario está autenticado", () => {
    stateRef.current = {
      user: {
        uid: "u1",
        displayName: "Ana Mallorca",
        email: "ana@example.com",
        photoURL: "https://example.com/avatar.jpg",
      },
      role: "user",
      loading: false,
    };

    initAuthNavbar("user");

    expect(document.getElementById("user-nav-name")?.textContent).toBe("Ana Mallorca");
    const img = document.querySelector("#user-nav-avatar img") as HTMLImageElement | null;
    expect(img).not.toBeNull();
    expect(img?.src).toBe("https://example.com/avatar.jpg");
  });

  it("renderiza emoji corto como texto y bloquea XSS en photoURL", () => {
    stateRef.current = {
      user: {
        uid: "u2",
        displayName: "",
        email: "pepe@example.com",
        photoURL: '"><img src=x onerror=alert(1)>',
      },
      role: "user",
      loading: false,
    };

    initAuthNavbar("user");

    expect(document.getElementById("user-nav-name")?.textContent).toBe("pepe");
    expect(document.querySelector("#user-nav-avatar img")).toBeNull();
    expect(document.getElementById("user-nav-avatar")?.textContent).toBe("👤");
  });

  it("renderiza preset emoji válido como texto", () => {
    stateRef.current = {
      user: {
        uid: "u3",
        displayName: "Joan",
        email: "joan@example.com",
        photoURL: "🦊",
      },
      role: "user",
      loading: false,
    };

    initAuthNavbar("user");

    expect(document.getElementById("user-nav-avatar")?.textContent).toBe("🦊");
  });

  it("limpia nombre y avatar cuando no hay sesión", () => {
    document.getElementById("user-nav-name")!.textContent = "Previo";
    initAuthNavbar("user");
    expect(document.getElementById("user-nav-name")?.textContent).toBe("");
    expect(document.getElementById("user-nav-avatar")?.textContent).toBe("👤");
  });

  it("ejecuta logout al pulsar el botón de cerrar sesión", async () => {
    initAuthNavbar("user");
    document.getElementById("user-logout-btn")?.click();
    expect(logoutMock).toHaveBeenCalledTimes(1);
  });
});
