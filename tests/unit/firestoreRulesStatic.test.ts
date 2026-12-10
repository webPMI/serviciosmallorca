/**
 * firestoreRulesStatic.test.ts
 *
 * 🛡️ ANÁLISIS ESTÁTICO DE FIRESTORE SECURITY RULES (GR-13 / SECURITY.md §2)
 *
 * Sin emulador (no requiere Java/Firebase CLI), verifica en CI que las invariantes
 * críticas de firestore.rules siguen presentes tras cualquier edición:
 *  1. rules_version 2 + fallback global deny-all.
 *  2. Inmutabilidad de rol y email en users/{uid}; create fuerza role 'user'.
 *  3. photoURL solo https:// o null; límites de longitud por campo.
 *  4. Escrituras de servicios reservadas a manager/admin.
 *  5. Aislamiento por UID (claims/submissions/deletion), ratings acotados [1..5].
 *  6. Bids del Cuadro de Honor ≥ 1.00 €; foro anclado a authorUid.
 *  7. Prohibición total de escrituras públicas (write: if true).
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const RULES_PATH = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "firestore.rules");
const RULES = readFileSync(RULES_PATH, "utf8");

describe("🛡️ Firestore Security Rules — invariantes críticas (GR-13)", () => {
  it("usa rules_version 2 y declara el fallback global deny-all", () => {
    expect(RULES).toContain("rules_version = '2'");
    expect(RULES).toMatch(/match\s+\/\{document=\*\*\}\s*\{[\s\S]*allow\s+read,\s*write:\s*if\s+false/);
  });

  it("users: inmutabilidad de rol y email; el registro fuerza role 'user'", () => {
    expect(RULES).toContain("request.resource.data.role == resource.data.role");
    expect(RULES).toContain("request.resource.data.role == 'user'");
    expect(RULES).toContain("request.resource.data.email == resource.data.email");
  });

  it("users: photoURL solo https:// o null; límites displayName 120 y email 254", () => {
    expect(RULES).toContain("val.matches('https://.*')");
    expect(RULES).toMatch(/withinLength\(request\.resource\.data\.displayName,\s*120\)/);
    expect(RULES).toMatch(/withinLength\(request\.resource\.data\.email,\s*254\)/);
  });

  it("borrado de usuarios exclusivo de admin; helper de roles presente", () => {
    expect(RULES).toMatch(/allow delete: if isSignedIn\(\) && getUserRole\(\) == 'admin';/);
    expect(RULES).toContain("function getUserRole()");
  });

  it("services: escritura reservada a manager/admin (lectura pública OK)", () => {
    const block = RULES.match(/match \/services\/\{serviceId\}\s*\{[\s\S]*?\n    \}/);
    expect(block).toBeTruthy();
    expect(block?.[0]).toContain("getUserRole() == 'manager'");
    expect(block?.[0]).toContain("getUserRole() == 'admin'");
  });

  it("aislamiento por UID en solicitudes (applicantUid == request.auth.uid)", () => {
    expect(RULES).toMatch(/applicantUid\s*==\s*request\.auth\.uid/);
    expect(RULES).toMatch(/withinLength\([^)]*2000\)/); // verificationProof ≤ 2000
    expect(RULES).toMatch(/withinLength\([^)]*5000\)/); // description ≤ 5000
  });

  it("reseñas: rating acotado [1..5] y autoría anclada al usuario autenticado", () => {
    expect(RULES).toMatch(/rating\s*>=\s*1/);
    expect(RULES).toMatch(/rating\s*<=\s*5/);
    expect(RULES).toMatch(/authorUid\s*==\s*request\.auth\.uid/);
  });

  it("Cuadro de Honor: sin colección honor_nominations en Firestore (fuente de verdad = D1)", () => {
    // El podio y el libro de pujas viven en Cloudflare D1 (honorBoardStore.ts).
    // Reglas huérfanas permitirían una vía alternativa de escritura sin auditoría.
    expect(RULES).not.toMatch(/match \/honor_nominations\//);
    expect(RULES).toMatch(/honor_spots/);
    expect(RULES).toMatch(/match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;/);
  });

  it("foro: creación anclada a authorUid y límites de longitud en contenido", () => {
    expect(RULES).toMatch(/match \/forum_topics\/\{topicId\}\s*\{[\s\S]*?authorUid\s*==\s*request\.auth\.uid/);
    // El contenido del tema está acotado a 10000 chars (rules + FORUM_LIMITS)
    expect(RULES).toMatch(/content\.size\(\)\s*<=\s*10000/);
    expect(RULES).toMatch(/content\.size\(\)\s*>=\s*15/);
  });

  it("foro topics: create exige contadores a 0, whitelist de campos y categoría válida", () => {
    const block = RULES.match(/match \/forum_topics\/\{topicId\}\s*\{[\s\S]*?\n    \}/);
    expect(block).toBeTruthy();
    const createSection = block?.[0].split("allow update")[0] ?? "";
    expect(createSection).toContain("hasOnly(forumTopicFields())");
    expect(createSection).toContain("isForumCategory(request.resource.data.category)");
    expect(createSection).toContain("request.resource.data.repliesCount == 0");
    expect(createSection).toContain("request.resource.data.likesCount == 0");
    expect(createSection).toContain("request.resource.data.likedUsers.size() == 0");
    expect(createSection).toContain("request.resource.data.title.size() >= 5");
    expect(createSection).toContain("request.resource.data.title.size() <= 150");
  });

  it("foro topics: like toggle solo admite delta ±1 del uid propio y likesCount == likedUsers.size()", () => {
    const block = RULES.match(/match \/forum_topics\/\{topicId\}\s*\{[\s\S]*?\n    \}/);
    expect(block?.[0]).toContain("request.resource.data.likesCount == request.resource.data.likedUsers.size()");
    expect(block?.[0]).toContain("request.resource.data.likedUsers.hasAll(resource.data.likedUsers)");
    expect(block?.[0]).toContain("resource.data.likedUsers.hasAll(request.resource.data.likedUsers)");
    expect(block?.[0]).toContain("!(request.auth.uid in resource.data.likedUsers)");
    expect(block?.[0]).toContain("repliesCount == resource.data.repliesCount + 1");
    expect(block?.[0]).toContain("repliesCount == resource.data.repliesCount - 1");
  });

  it("foro replies: create con whitelist, contadores a 0 y like toggle propio", () => {
    const block = RULES.match(/match \/forum_replies\/\{replyId\}\s*\{[\s\S]*?\n    \}/);
    expect(block).toBeTruthy();
    expect(block?.[0]).toContain("hasOnly(forumReplyFields())");
    expect(block?.[0]).toContain("request.resource.data.likesCount == 0");
    expect(block?.[0]).toContain("request.resource.data.likedUsers.size() == 0");
    expect(block?.[0]).toContain("request.resource.data.content.size() <= 5000");
    expect(block?.[0]).toContain("request.resource.data.likesCount == request.resource.data.likedUsers.size()");
  });

  it("forum_reports: create validado (reason enum, reporterUid, status pending) y lectura solo admin/autor", () => {
    const block = RULES.match(/match \/forum_reports\/\{reportId\}\s*\{[\s\S]*?\n    \}/);
    expect(block).toBeTruthy();
    expect(block?.[0]).toContain("request.resource.data.reporterUid == request.auth.uid");
    expect(block?.[0]).toContain("request.resource.data.status == 'pending'");
    expect(block?.[0]).toContain("'spam', 'offensive', 'misinformation', 'other'");
    expect(block?.[0]).toContain("resource.data.reporterUid == request.auth.uid");
    expect(block?.[0]).toContain("allow update, delete: if isSignedIn() && getUserRole() == 'admin'");
  });

  it("prohibición total de escrituras públicas (nunca 'write: if true')", () => {
    expect(RULES).not.toMatch(/write:\s*if\s+true/i);
  });

  it("service_overrides: sello y titularidad blindados para managers (INV-01/INV-02 · P0-1/P0-4)", () => {
    const block = RULES.match(/match \/service_overrides\/\{slug\}\s*\{[\s\S]*?\n    \}/);
    expect(block).toBeTruthy();

    // Lista canónica de campos protegidos + uso obligatorio en create/update
    expect(RULES).toContain("function verificationFields()");
    const protectedFields = [
      "verified",
      "verificationStatus",
      "trustLevel",
      "confidenceScore",
      "lastVerifiedAt",
      "verificationMethod",
      "documentUrl",
      "verifiedByUid",
      "verifiedByRole",
      "isClaimed",
      "claimedByUid",
      "claimedAt",
    ];
    for (const field of protectedFields) {
      expect(RULES).toContain(`'${field}'`);
    }

    expect(block?.[0]).toContain("!request.resource.data.keys().hasAny(verificationFields())");
    expect(block?.[0]).toContain(".diff(resource.data).affectedKeys().hasAny(verificationFields())");
    // La titularidad no puede moverse en una actualización de manager
    expect(block?.[0]).toContain("resource.data.ownerUid == request.auth.uid");
    expect(block?.[0]).toContain("request.resource.data.ownerUid == request.auth.uid");
    expect(block?.[0]).toMatch(/hasAny\(\['ownerUid'\]\)/);
  });

  it("service_claims: deduplicación por ID determinista y estado 'pending' obligatorio (INV-04 · P0-3)", () => {
    const block = RULES.match(/match \/service_claims\/\{claimId\}\s*\{[\s\S]*?\n    \}/);
    expect(block).toBeTruthy();
    expect(block?.[0]).toContain("request.resource.data.status == 'pending'");
    expect(block?.[0]).toMatch(/!exists\(\/databases\/\$\(database\)\/documents\/service_claims\/\$\(claimId\)\)/);
    expect(block?.[0]).toContain("request.resource.data.applicantUid == request.auth.uid");
    expect(block?.[0]).toContain("resource.data.status == 'pending'");
  });

  it("service_claims: exige un CIF/NIF y evidencia HTTPS antes de aceptar solicitudes (INV-01 · GR-11)", () => {
    const block = RULES.match(/match \/service_claims\/\{claimId\}\s*\{[\s\S]*?\n    \}/);
    expect(block?.[0]).toContain("'businessTaxId'");
    expect(block?.[0]).toContain("'documentUrl'");
    expect(block?.[0]).toContain("request.resource.data.documentUrl.matches('https://.*')");
    expect(block?.[0]).toContain("request.resource.data.verificationMethod in");
  });
});
