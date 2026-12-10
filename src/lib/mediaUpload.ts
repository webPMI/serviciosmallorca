import { getStorage, ref, uploadBytes, getDownloadURL } from "firebase/storage";
import { app, isFirebaseConfigured } from "./firebase";

export const ALLOWED_IMAGE_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

export interface ImageValidationResult {
  valid: boolean;
  error?: string;
}

/**
 * Valida que el archivo sea JPG, PNG o WebP y no supere los 5 MB.
 */
export function validateImageFile(
  file: Pick<File, "type" | "size" | "name"> | null | undefined,
): ImageValidationResult {
  if (!file) {
    return { valid: false, error: "No se seleccionó ningún archivo." };
  }
  if (!ALLOWED_IMAGE_MIME_TYPES.includes(file.type as (typeof ALLOWED_IMAGE_MIME_TYPES)[number])) {
    return {
      valid: false,
      error: "Formato no permitido. Usa únicamente imágenes JPG, PNG o WebP.",
    };
  }
  if (file.size <= 0 || file.size > MAX_IMAGE_SIZE_BYTES) {
    return {
      valid: false,
      error: "La imagen supera el límite máximo de 5 MB.",
    };
  }
  return { valid: true };
}

function sanitizeFileName(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^\w.-]+/g, "-")
      .replace(/-+/g, "-")
      .slice(0, 60) || "foto.jpg"
  );
}

/**
 * Sube una imagen de negocio a Firebase Storage y devuelve su URL pública `https://`.
 * Si Firebase Storage no está configurado o falla, lanza un error descriptivo para que la UI
 * permita continuar pegando una URL `https://` externa.
 */
export async function uploadBusinessImage(file: File, uid: string, scope: string = "listing"): Promise<string> {
  const check = validateImageFile(file);
  if (!check.valid) {
    throw new Error(check.error || "Archivo de imagen no válido.");
  }
  if (!isFirebaseConfigured) {
    throw new Error("Firebase Storage no está configurado. Puedes pegar una URL https:// de tu imagen.");
  }
  if (!uid) {
    throw new Error("Debes iniciar sesión para subir imágenes.");
  }

  const storage = getStorage(app);
  const safeScope = scope.replace(/[^\w-]+/g, "_").slice(0, 60) || "listing";
  const path = `businesses/${uid}/${safeScope}-${Date.now()}-${sanitizeFileName(file.name)}`;
  const storageRef = ref(storage, path);

  try {
    await uploadBytes(storageRef, file, { contentType: file.type });
    return await getDownloadURL(storageRef);
  } catch (err: any) {
    const code = err?.code || "";
    if (code === "storage/unauthorized" || code === "storage/bucket-not-found") {
      throw new Error(
        "No se pudo subir al almacenamiento (permisos o bucket no activo). Puedes pegar una URL https:// directamente.",
      );
    }
    throw new Error(err?.message || "Error al subir la imagen. Intenta de nuevo o pega una URL https://.");
  }
}
