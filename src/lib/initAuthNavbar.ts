/**
 * Auth Navbar Initializer
 *
 * Shared logic for all authenticated navbar variants (User, Manager, Admin).
 * Handles:
 *   1. Binding the user name & avatar to authStore
 *   2. Binding the logout button
 *
 * Eliminates ~20 duplicated lines per navbar variant.
 *
 * Usage:
 *   import { initAuthNavbar } from "../lib/initAuthNavbar";
 *   initAuthNavbar("user");
 */

import { authStore } from "./authStore";

type RolePrefix = "user" | "manager" | "admin";

const ROLE_FALLBACK: Record<RolePrefix, string> = {
  user: "Atleta",
  manager: "Manager",
  admin: "Admin",
};

const DEFAULT_AVATAR: Record<RolePrefix, string> = {
  user: "👤",
  manager: "🏢",
  admin: "👑",
};

function getLocaleHomePath(): string {
  if (typeof window === "undefined") return "/";
  const firstSeg = window.location.pathname.split("/").filter(Boolean)[0];
  return firstSeg && ["es", "en", "ca", "de"].includes(firstSeg) ? `/${firstSeg}/` : "/";
}

function renderAvatar(el: HTMLElement | null, photoURL: string | null | undefined, prefix: RolePrefix): void {
  if (!el) return;
  el.textContent = "";
  const trimmed = photoURL?.trim();
  if (trimmed && /^https?:\/\//i.test(trimmed)) {
    const img = document.createElement("img");
    img.src = trimmed;
    img.alt = "Avatar";
    img.className = "avatar-img";
    el.appendChild(img);
  } else if (trimmed && trimmed.length <= 8) {
    el.textContent = trimmed;
  } else {
    el.textContent = DEFAULT_AVATAR[prefix];
  }
}

export function initAuthNavbar(prefix: RolePrefix): void {
  const userNameEl = document.getElementById(`${prefix}-nav-name`);
  const userAvatarEl = document.getElementById(`${prefix}-nav-avatar`);
  const logoutBtn = document.getElementById(`${prefix}-logout-btn`);

  // 1. Reactive user info
  authStore.subscribe(({ user }) => {
    if (!user) {
      if (userNameEl) userNameEl.textContent = "";
      renderAvatar(userAvatarEl, null, prefix);
      return;
    }

    if (userNameEl) {
      userNameEl.textContent = user.displayName || user.email?.split("@")[0] || ROLE_FALLBACK[prefix];
    }

    renderAvatar(userAvatarEl, user.photoURL, prefix);
  });

  // 2. Logout
  if (logoutBtn) {
    logoutBtn.addEventListener("click", async () => {
      await authStore.logout();
      window.location.href = getLocaleHomePath();
    });
  }
}
