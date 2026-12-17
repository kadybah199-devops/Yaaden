// Yaaden — helpers partagés des fonctions API (Vercel, ESM).
// Stockage : magasin Blob privé « yaaden-data », un fichier JSON par objet.
// Le jeton vit dans BLOB_READ_WRITE_TOKEN (Vercel), jamais dans le code.
import { list, get, put, del } from '@vercel/blob';
import { createHash, timingSafeEqual, randomBytes } from 'node:crypto';

/* CORS : l'application Android (Capacitor) appelle ces API depuis une autre
   origine que yaaden.vercel.app, donc on autorise toutes les origines. */
export function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-admin-code, x-device-id, x-device-secret');
}

export function send(res, status, obj) {
  setCors(res);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  return res.status(status).json(obj);
}

/* Répond aux requêtes pré-vol (OPTIONS) du navigateur / de l'application. */
export function handleOptions(req, res) {
  if (req.method === 'OPTIONS') {
    setCors(res);
    res.status(200).end();
    return true;
  }
  return false;
}

export function token() {
  return process.env.BLOB_READ_WRITE_TOKEN || null;
}

export function requireToken(res) {
  const t = token();
  if (!t) {
    send(res, 500, { ok: false, error: 'Stockage non configuré.' });
    return null;
  }
  return t;
}

/* Code admin (page admin.html) : en-tête « x-admin-code », comparé à
   la variable d'environnement ADMIN_CODE. Comparaison à temps constant
   (empreintes SHA-256) et frein anti-force-brute : après 5 échecs en
   10 minutes depuis la même adresse, les essais sont refusés (429). */
const adminFailures = new Map();

export function clientIp(req) {
  const fwd = req.headers && req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd) return fwd.split(',')[0].trim();
  return (req.socket && req.socket.remoteAddress) || 'inconnu';
}

export function adminOk(req) {
  const code = process.env.ADMIN_CODE;
  if (!code) return false;
  const given = req.headers['x-admin-code'];
  if (typeof given !== 'string' || given.length === 0) return false;
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(code).digest();
  return timingSafeEqual(a, b);
}

export function requireAdmin(req, res) {
  if (!process.env.ADMIN_CODE) {
    send(res, 500, { ok: false, error: 'Code admin non configuré.' });
    return false;
  }
  const ip = clientIp(req);
  const now = Date.now();
  const rec = adminFailures.get(ip);
  if (rec && rec.count >= 5 && now - rec.first < 10 * 60 * 1000) {
    send(res, 429, { ok: false, error: 'Trop de tentatives. Réessayez dans quelques minutes.' });
    return false;
  }
  if (!adminOk(req)) {
    if (!rec || now - rec.first >= 10 * 60 * 1000) adminFailures.set(ip, { count: 1, first: now });
    else rec.count += 1;
    send(res, 401, { ok: false, error: 'Code incorrect.' });
    return false;
  }
  adminFailures.delete(ip);
  return true;
}

/* Nettoie une valeur texte : caractères de contrôle retirés, espaces
   superflus coupés, longueur plafonnée. */
export function clean(value, max) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
}

export function newId() {
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
}

export function readBody(req) {
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  if (!body || typeof body !== 'object') body = {};
  return body;
}

/* Refuse les corps de requête démesurés (32 Ko suffisent largement :
   les formulaires Yaaden font quelques centaines d'octets). */
export function rejectOversized(req, res) {
  const len = Number(req.headers && req.headers['content-length']);
  const strLen = typeof req.body === 'string' ? req.body.length : 0;
  if ((Number.isFinite(len) && len > 32768) || strLen > 32768) {
    send(res, 413, { ok: false, error: 'Requête trop volumineuse.' });
    return true;
  }
  return false;
}

/* Numéro de téléphone plausible : 8 à 15 chiffres, « + » initial accepté,
   espaces et tirets tolérés (formats guinéen et international). */
export function validPhone(value) {
  if (typeof value !== 'string') return false;
  const digits = value.replace(/[\s.\-()]/g, '');
  return /^\+?\d{8,15}$/.test(digits);
}

/* Plaque d'immatriculation plausible : lettres, chiffres, espaces, tirets. */
export function validPlate(value) {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9 -]{3,19}$/.test(value.trim());
}

/* Identifiant sûr pour un chemin de magasin : lettres, chiffres, - et _.
   Bloque toute tentative de sortie du préfixe (« ../ »). */
export function validId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{4,60}$/.test(value);
}

/* Lit un fichier JSON du magasin ; null s'il n'existe pas ou est illisible.
   IMPORTANT : `useCache: false` est obligatoire — sinon `get()` lit une
   copie en cache du CDN et renvoie l'ancienne version après une réécriture
   (une vérification validée restait « en attente », un trajet annulé restait
   « actif »). On réessaie 3 fois avant de conclure à l'absence. */
export async function getJson(pathname, t) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const result = await get(pathname, { access: 'private', token: t, useCache: false });
      const text = await new Response(result.stream).text();
      return JSON.parse(text);
    } catch (e) {
      if (attempt < 2) await new Promise((r) => setTimeout(r, 400));
    }
  }
  return null;
}

export async function putJson(pathname, obj, t) {
  await put(pathname, JSON.stringify(obj), {
    access: 'private',
    contentType: 'application/json',
    allowOverwrite: true,
    cacheControlMaxAge: 0,
    token: t,
  });
}

export async function delBlob(pathname, t) {
  await del(pathname, { token: t });
}

/* Liste tous les objets JSON sous un préfixe (plus récents d'abord). */
export async function listJson(prefix, t) {
  const out = [];
  let cursor;
  let hasMore = true;
  let guard = 0;
  while (hasMore && guard < 10) {
    guard += 1;
    const page = await list({ prefix, limit: 100, cursor, token: t });
    for (const blob of page.blobs) {
      const obj = await getJson(blob.pathname, t);
      if (obj) {
        obj._pathname = blob.pathname;
        out.push(obj);
      }
    }
    hasMore = page.hasMore;
    cursor = page.cursor;
  }
  out.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  return out;
}

/* ---------- Jeton secret d'appareil (Lot 1 sécurité) ----------
   Chaque appareil (deviceId) est lié à un secret généré par le serveur,
   conservé en localStorage sur le téléphone et stocké ici uniquement sous
   forme d'empreinte SHA-256 (devices/<device_id>.json). Les actions
   sensibles exigent l'en-tête « x-device-secret » : connaître le seul
   identifiant d'un conducteur ou d'un passager ne suffit plus à agir à
   sa place. Migration douce : au premier lancement de la v7.4, l'appareil
   réclame son secret (POST /api/devices) et conserve son statut existant
   (vérification comprise). Si un secret est déjà lié et que l'appareil ne
   le possède pas, l'admin peut le réinitialiser (DELETE /api/devices). */
export function hashSecret(secret) {
  return createHash('sha256').update(String(secret)).digest('hex');
}

export function newSecret() {
  return randomBytes(32).toString('hex');
}

/* Vérifie le secret présenté pour un appareil. Renvoie true/false. */
export async function deviceSecretOk(deviceId, secret, t) {
  if (!validId(deviceId) || typeof secret !== 'string' || secret.length < 32) return false;
  const rec = await getJson('devices/' + deviceId + '.json', t);
  if (!rec || !rec.secret_hash) return false;
  const a = createHash('sha256').update(secret).digest();
  const b = Buffer.from(rec.secret_hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

/* Identifiant + secret présentés dans les en-têtes (lectures authentifiées). */
export function deviceHeaders(req) {
  const id = req.headers && req.headers['x-device-id'];
  const secret = req.headers && req.headers['x-device-secret'];
  return {
    id: typeof id === 'string' ? id : '',
    secret: typeof secret === 'string' ? secret : '',
  };
}

/* Exige le secret de l'appareil indiqué ; répond 401 et renvoie false sinon. */
export async function requireDevice(req, res, deviceId, t) {
  const { secret } = deviceHeaders(req);
  if (await deviceSecretOk(deviceId, secret, t)) return true;
  send(res, 401, { ok: false, error: 'Session d’appareil invalide. Rouvrez l’application puis réessayez.', code: 'bad_device_secret' });
  return false;
}

/* ---------- Limitation de débit (en mémoire d'instance) ----------
   Frein anti-abus sur les écritures : fenêtre glissante par clé
   (appareil ou IP). Limite honnête : la mémoire est propre à chaque
   instance serverless et se réinitialise à froid ; c'est un frein contre
   les scripts simples, pas une garantie. La vraie protection viendra
   avec les comptes + base de données (Lot 2). */
const rateBuckets = new Map();

export function rateLimited(key, max, windowMs) {
  const now = Date.now();
  let arr = rateBuckets.get(key) || [];
  arr = arr.filter((ts) => now - ts < windowMs);
  if (arr.length >= max) {
    rateBuckets.set(key, arr);
    return true;
  }
  arr.push(now);
  rateBuckets.set(key, arr);
  if (rateBuckets.size > 5000) rateBuckets.clear();
  return false;
}

/* ---------- Journal minimal des décisions admin ----------
   Une entrée par décision sensible (audit/<horodatage>-<id>.json).
   Jamais exposé publiquement ; lecture via le magasin uniquement. */
export async function logAdmin(action, details, t) {
  try {
    const id = Date.now().toString(36) + '-' + randomBytes(4).toString('hex');
    await putJson('audit/' + id + '.json', {
      id,
      at: new Date().toISOString(),
      action,
      details: details || {},
    }, t);
  } catch (e) { /* le journal ne doit jamais bloquer l'action admin */ }
}

export function todayISO() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}
