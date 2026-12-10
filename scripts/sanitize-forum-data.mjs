#!/usr/bin/env node
/**
 * scripts/sanitize-forum-data.mjs
 *
 * Saneamiento de datos legacy del foro comunitario ANTES de activar las rules
 * endurecidas en producción. Detecta y corrige inconsistencias que harían
 * fallar operaciones legítimas (likes, contadores, categorías).
 *
 * Uso:
 *   node scripts/sanitize-forum-data.mjs            # dry-run (solo reporta)
 *   node scripts/sanitize-forum-data.mjs --apply    # aplica correcciones
 *
 * Requiere en .env (o variables de entorno):
 *   PUBLIC_FIREBASE_API_KEY, PUBLIC_FIREBASE_AUTH_DOMAIN,
 *   PUBLIC_FIREBASE_PROJECT_ID, PUBLIC_FIREBASE_STORAGE_BUCKET,
 *   PUBLIC_FIREBASE_MESSAGING_SENDER_ID, PUBLIC_FIREBASE_APP_ID
 *   FORUM_ADMIN_EMAIL, FORUM_ADMIN_PASSWORD  (cuenta con role 'admin')
 *
 * GR-11: no inventa datos — solo normaliza campos ya existentes.
 */
import { initializeApp } from "firebase/app";
import { getAuth, signInWithEmailAndPassword } from "firebase/auth";
import { getFirestore, collection, getDocs, doc, updateDoc } from "firebase/firestore";

// Cargar .env si existe (Node >= 20.6)
try {
  process.loadEnvFile();
} catch {
  /* sin .env: usa variables de entorno del sistema */
}

const APPLY = process.argv.includes("--apply");
const VALID_CATEGORIES = new Set(["recomendaciones", "preguntas", "experiencias", "guias", "emprendimientos", "rutas"]);
const LIMITS = {
  topicTitleMax: 150,
  topicContentMax: 10000,
  replyContentMax: 5000,
  authorNameMax: 80,
  authorAvatarMax: 1000,
};

const requiredEnv = [
  "PUBLIC_FIREBASE_API_KEY",
  "PUBLIC_FIREBASE_AUTH_DOMAIN",
  "PUBLIC_FIREBASE_PROJECT_ID",
  "FORUM_ADMIN_EMAIL",
  "FORUM_ADMIN_PASSWORD",
];
const missing = requiredEnv.filter((k) => !process.env[k]);
if (missing.length) {
  console.error(`❌ Faltan variables de entorno: ${missing.join(", ")}`);
  process.exit(1);
}

const app = initializeApp({
  apiKey: process.env.PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.PUBLIC_FIREBASE_APP_ID,
});

const auth = getAuth(app);
const db = getFirestore(app);

await signInWithEmailAndPassword(auth, process.env.FORUM_ADMIN_EMAIL, process.env.FORUM_ADMIN_PASSWORD);
console.log(`✅ Conectado como ${process.env.FORUM_ADMIN_EMAIL} (${APPLY ? "APPLY" : "DRY-RUN"})\n`);

function isAvatarOk(v) {
  if (typeof v !== "string") return false;
  if (/^https:\/\//i.test(v)) return v.length <= LIMITS.authorAvatarMax;
  return v.trim().length > 0 && v.trim().length <= 16;
}

function truncate(s, max) {
  return typeof s === "string" && s.length > max ? s.slice(0, max) : s;
}

const fixes = { topics: 0, replies: 0, details: [] };

async function fetchAll(colName) {
  const out = [];
  const snap = await getDocs(collection(db, colName));
  snap.forEach((d) => out.push({ id: d.id, data: d.data() }));
  return out;
}

// 1) Contar replies por topicId (repliesCount autoritativo)
const replies = await fetchAll("forum_replies");
const replyCountByTopic = new Map();
for (const r of replies) {
  const tid = r.data.topicId;
  if (typeof tid === "string") replyCountByTopic.set(tid, (replyCountByTopic.get(tid) || 0) + 1);
}

// 2) Saneadar topics
const topics = await fetchAll("forum_topics");
for (const t of topics) {
  const d = t.data;
  const patch = {};

  if (typeof d.category !== "string" || !VALID_CATEGORIES.has(d.category)) {
    patch.category = "preguntas";
    fixes.details.push(`topic ${t.id}: category '${d.category}' → 'preguntas'`);
  }

  const liked = Array.isArray(d.likedUsers) ? d.likedUsers.filter((u) => typeof u === "string") : [];
  const likesCount = typeof d.likesCount === "number" ? d.likesCount : liked.length;
  if (!Array.isArray(d.likedUsers) || liked.length !== d.likedUsers.length || likesCount !== liked.length) {
    patch.likedUsers = liked;
    patch.likesCount = liked.length;
    fixes.details.push(`topic ${t.id}: likesCount ${likesCount} → ${liked.length} (likedUsers=${liked.length})`);
  }

  const expectedReplies = replyCountByTopic.get(t.id) ?? 0;
  if (d.repliesCount !== expectedReplies) {
    patch.repliesCount = expectedReplies;
    fixes.details.push(`topic ${t.id}: repliesCount ${d.repliesCount} → ${expectedReplies} (real)`);
  }

  if (!isAvatarOk(d.authorAvatar)) {
    patch.authorAvatar = "🌴";
    fixes.details.push(`topic ${t.id}: authorAvatar inválido → '🌴'`);
  }
  const name = truncate(typeof d.authorName === "string" ? d.authorName.trim() : "", LIMITS.authorNameMax);
  if (name !== d.authorName) {
    patch.authorName = name || "Vecino de Mallorca";
    fixes.details.push(`topic ${t.id}: authorName truncado`);
  }
  const title = truncate(typeof d.title === "string" ? d.title.trim() : "", LIMITS.topicTitleMax);
  if (title !== d.title) {
    patch.title = title;
    fixes.details.push(`topic ${t.id}: title truncado a ${LIMITS.topicTitleMax}`);
  }
  const content = truncate(typeof d.content === "string" ? d.content : "", LIMITS.topicContentMax);
  if (content !== d.content) {
    patch.content = content;
    fixes.details.push(`topic ${t.id}: content truncado a ${LIMITS.topicContentMax}`);
  }

  if (Object.keys(patch).length) {
    fixes.topics++;
    if (APPLY) await updateDoc(doc(db, "forum_topics", t.id), patch);
  }
}

// 3) Saneadar replies
for (const r of replies) {
  const d = r.data;
  const patch = {};

  const liked = Array.isArray(d.likedUsers) ? d.likedUsers.filter((u) => typeof u === "string") : [];
  const likesCount = typeof d.likesCount === "number" ? d.likesCount : liked.length;
  if (!Array.isArray(d.likedUsers) || liked.length !== d.likedUsers.length || likesCount !== liked.length) {
    patch.likedUsers = liked;
    patch.likesCount = liked.length;
    fixes.details.push(`reply ${r.id}: likesCount ${likesCount} → ${liked.length}`);
  }

  if (!isAvatarOk(d.authorAvatar)) {
    patch.authorAvatar = "💬";
    fixes.details.push(`reply ${r.id}: authorAvatar inválido → '💬'`);
  }
  const content = truncate(typeof d.content === "string" ? d.content : "", LIMITS.replyContentMax);
  if (content !== d.content) {
    patch.content = content;
    fixes.details.push(`reply ${r.id}: content truncado a ${LIMITS.replyContentMax}`);
  }

  if (Object.keys(patch).length) {
    fixes.replies++;
    if (APPLY) await updateDoc(doc(db, "forum_replies", r.id), patch);
  }
}

console.log(`\n📊 Resultado (${APPLY ? "APLICADO" : "DRY-RUN"}):`);
console.log(`   Topics corregidos: ${fixes.topics}/${topics.length}`);
console.log(`   Replies corregidos: ${fixes.replies}/${replies.length}`);
if (fixes.details.length) {
  console.log(`\n📝 Detalle:`);
  for (const line of fixes.details.slice(0, 100)) console.log(`   - ${line}`);
  if (fixes.details.length > 100) console.log(`   … y ${fixes.details.length - 100} más`);
} else {
  console.log(`   ✅ Sin inconsistencias detectadas.`);
}
if (!APPLY && fixes.topics + fixes.replies > 0) {
  console.log(`\n💡 Ejecuta con --apply para aplicar las correcciones.`);
}
