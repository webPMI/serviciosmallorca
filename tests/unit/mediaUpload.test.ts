import { describe, it, expect, vi, beforeEach } from "vitest";

const { getStorageMock, refMock, uploadBytesMock, getDownloadURLMock } = vi.hoisted(() => ({
  getStorageMock: vi.fn(() => ({ app: "mock" })),
  refMock: vi.fn((_storage: any, path: string) => ({ fullPath: path })),
  uploadBytesMock: vi.fn().mockResolvedValue({}),
  getDownloadURLMock: vi.fn().mockResolvedValue("https://firebasestorage.googleapis.com/v0/b/test/o/foto.jpg"),
}));

vi.mock("firebase/storage", () => ({
  getStorage: getStorageMock,
  ref: refMock,
  uploadBytes: uploadBytesMock,
  getDownloadURL: getDownloadURLMock,
}));

vi.mock("../../src/lib/firebase", () => ({
  app: {},
  isFirebaseConfigured: true,
}));

import { validateImageFile, uploadBusinessImage, MAX_IMAGE_SIZE_BYTES } from "../../src/lib/mediaUpload";

describe("mediaUpload", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("acepta JPG, PNG y WebP dentro del límite de 5 MB", () => {
    expect(validateImageFile({ type: "image/jpeg", size: 1024, name: "a.jpg" }).valid).toBe(true);
    expect(validateImageFile({ type: "image/png", size: 2048, name: "b.png" }).valid).toBe(true);
    expect(validateImageFile({ type: "image/webp", size: 5000, name: "c.webp" }).valid).toBe(true);
  });

  it("rechaza tipos MIME no permitidos o archivos demasiado grandes", () => {
    expect(validateImageFile({ type: "image/svg+xml", size: 500, name: "xss.svg" }).valid).toBe(false);
    expect(validateImageFile({ type: "application/pdf", size: 500, name: "doc.pdf" }).valid).toBe(false);
    expect(validateImageFile({ type: "image/jpeg", size: MAX_IMAGE_SIZE_BYTES + 1, name: "huge.jpg" }).valid).toBe(
      false,
    );
    expect(validateImageFile(null).valid).toBe(false);
  });

  it("sube una imagen válida a Firebase Storage y devuelve la URL https://", async () => {
    const file = new File(["abc"], "Mi Foto.jpg", { type: "image/jpeg" });
    const url = await uploadBusinessImage(file, "uid-123", "mi-negocio");
    expect(url).toBe("https://firebasestorage.googleapis.com/v0/b/test/o/foto.jpg");
    expect(refMock).toHaveBeenCalledTimes(1);
    expect(refMock.mock.calls[0][1]).toMatch(/^businesses\/uid-123\/mi-negocio-\d+-mi-foto\.jpg$/);
    expect(uploadBytesMock).toHaveBeenCalledTimes(1);
  });

  it("lanza error claro si falta uid o si el archivo no es válido", async () => {
    const badFile = new File(["abc"], "bad.gif", { type: "image/gif" });
    await expect(uploadBusinessImage(badFile, "uid-123")).rejects.toThrow(/Formato no permitido/);

    const goodFile = new File(["abc"], "ok.png", { type: "image/png" });
    await expect(uploadBusinessImage(goodFile, "")).rejects.toThrow(/iniciar sesión/);
  });
});
