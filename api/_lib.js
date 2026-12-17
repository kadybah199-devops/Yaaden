// Yaaden — helpers partagés des fonctions API (Vercel, ESM).
// Stockage : magasin Blob privé « yaaden-data », un fichier JSON par objet.
// Le jeton vit dans BLOB_READ_WRITE_TOKEN (Vercel), jamais dans le code.
import { list, get, put, del } from '@vercel/blob';
import { pgEnabled, pgGetJson, pgPutJson, pgDel, pgListJson } from './_pg.js';
export { withTransaction, lockRide, lockBooking, pgEnabled } from './_pg.js';
import { createHash, createHmac, timingSafeEqual, randomBytes, randomInt, scryptSync } from 'node:crypto';

/* CORS : l'application Android (Capacitor) appelle ces API depuis une autre
   origine que yaaden.vercel.app, donc on autorise toutes les origines. */
export function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-admin-code, x-admin-session, x-device-id, x-device-secret, x-session-token');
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
  if (pgEnabled()) return 'postgres';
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
  if (pgEnabled()) return pgGetJson(pathname);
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
  if (pgEnabled()) return pgPutJson(pathname, obj);
  await put(pathname, JSON.stringify(obj), {
    access: 'private',
    contentType: 'application/json',
    allowOverwrite: true,
    cacheControlMaxAge: 0,
    token: t,
  });
}

export async function delBlob(pathname, t) {
  if (pgEnabled()) return pgDel(pathname);
  await del(pathname, { token: t });
}

/* Liste tous les objets JSON sous un préfixe (plus récents d'abord). */
export async function listJson(prefix, t) {
  if (pgEnabled()) return pgListJson(prefix);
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
export async function logAdmin(action, details, t, actor, before, after) {
  try {
    const id = Date.now().toString(36) + '-' + randomBytes(4).toString('hex');
    await putJson('audit/' + id + '.json', {
      id,
      at: new Date().toISOString(),
      action,
      actor: actor ? { id: actor.id || null, username: actor.username || null,
        role: actor.role || null, via: actor.via || null } : null,
      details: details || {},
      before: before === undefined ? null : before,
      after: after === undefined ? null : after,
    }, t);
  } catch (e) { /* le journal ne doit jamais bloquer l'action admin */ }
}

export function todayISO() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

/* ---------- Lot 2 : comptes, sessions, documents, notes, blocages ---------- */

/* Normalise un téléphone en format international +<chiffres>.
   Guinée par défaut : 620 12 34 56 / 0620123456 / 224620123456 → +224620123456.
   Renvoie null si le numéro est implausible. */
export function normalizePhone(value) {
  if (typeof value !== 'string') return null;
  let v = value.replace(/[\s.\-()]/g, '');
  if (v.startsWith('00')) v = '+' + v.slice(2);
  if (!v.startsWith('+')) {
    if (/^224\d{9}$/.test(v)) v = '+' + v;
    else if (/^0\d{9}$/.test(v)) v = '+224' + v.slice(1);
    else if (/^\d{9}$/.test(v)) v = '+224' + v;
    else return null;
  }
  return /^\+\d{8,15}$/.test(v) ? v : null;
}

/* Empreinte d'un téléphone normalisé : sert de nom de fichier sans
   exposer le numéro en clair dans les chemins du magasin. */
export function phoneHash(normalizedPhone) {
  return createHash('sha256').update(String(normalizedPhone)).digest('hex');
}

/* Clé publique stable d'un conducteur (blocage, avis) : HMAC tronqué de
   driver_id, non réversible, ne révèle pas l'identifiant d'appareil.
   Poser DRIVER_KEY_SECRET en production pour un secret propre. */
export function driverKey(driverId) {
  const secret = process.env.DRIVER_KEY_SECRET || 'yaaden-driver-key-v1';
  return createHmac('sha256', secret).update(String(driverId)).digest('hex').slice(0, 32);
}

export function newOtpCode() {
  return String(randomInt(0, 1000000)).padStart(6, '0');
}

/* Date ISO réelle AAAA-MM-JJ (ou null). */
export function validDateISO(value) {
  if (typeof value !== 'string') return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

/* Documents conducteur suivis pour expiration (Lot 2). */
export const DOC_EXPIRY_FIELDS = {
  license: 'license_expiry',
  registration: 'registration_expiry',
  insurance: 'insurance_expiry',
};

/* État d'expiration des documents d'une vérification :
   { expired: ['insurance', ...], expiring_soon: [{document, expiry, days}] }.
   Un document sans date renseignée n'est ni expiré ni en alerte
   (rétrocompatibilité avec les anciens dossiers). */
export function documentExpiryInfo(verif) {
  const expired = [];
  const soon = [];
  if (!verif) return { expired, expiring_soon: soon };
  const today = todayISO();
  const in30 = new Date(today + 'T12:00:00Z');
  in30.setUTCDate(in30.getUTCDate() + 30);
  const limit = in30.toISOString().slice(0, 10);
  for (const [doc, field] of Object.entries(DOC_EXPIRY_FIELDS)) {
    const expiry = verif[field];
    if (!validDateISO(expiry)) continue;
    if (expiry < today) expired.push(doc);
    else if (expiry <= limit) {
      const days = Math.round((new Date(expiry + 'T12:00:00Z') - new Date(today + 'T12:00:00Z')) / 86400000);
      soon.push({ document: doc, expiry, days });
    }
  }
  return { expired, expiring_soon: soon };
}

/* Session de compte : jeton aléatoire renvoyé une fois au client,
   seule son empreinte est stockée (sessions/<empreinte>.json). */
export function sessionTokenFromReq(req) {
  const tok = req.headers && req.headers['x-session-token'];
  return typeof tok === 'string' && tok.length >= 32 ? tok : '';
}

export async function accountFromSession(req, t) {
  const tok = sessionTokenFromReq(req);
  if (!tok) return null;
  const sess = await getJson('sessions/' + hashSecret(tok) + '.json', t);
  if (!sess || !sess.account_id) return null;
  if (sess.expires_at && sess.expires_at < new Date().toISOString()) return null;
  const account = await getJson('accounts/' + sess.account_id + '.json', t);
  return account && account.id ? account : null;
}

/* Compte lié à un appareil (devices/<id>.json → account_id), ou null. */
export async function accountIdForDevice(deviceId, t) {
  if (!validId(deviceId)) return null;
  const rec = await getJson('devices/' + deviceId + '.json', t);
  return rec && rec.account_id ? rec.account_id : null;
}

/* Lie un appareil à un compte sans toucher à son jeton secret. */
export async function linkDeviceToAccount(deviceId, accountId, t) {
  if (!validId(deviceId) || !accountId) return;
  const rec = (await getJson('devices/' + deviceId + '.json', t)) || { device_id: deviceId };
  rec.account_id = accountId;
  rec.linked_at = new Date().toISOString();
  await putJson('devices/' + deviceId + '.json', rec, t);
}

/* Moyennes d'avis par conducteur : { driver_id: {avg, count} }. */
export async function ratingsByDriver(t) {
  const all = await listJson('ratings/', t);
  const map = {};
  for (const r of all) {
    if (!r.driver_id || !Number.isInteger(r.stars)) continue;
    const cur = map[r.driver_id] || { sum: 0, count: 0 };
    cur.sum += r.stars;
    cur.count += 1;
    map[r.driver_id] = cur;
  }
  for (const k of Object.keys(map)) {
    map[k] = { avg: Math.round((map[k].sum / map[k].count) * 10) / 10, count: map[k].count };
  }
  return map;
}

/* Clés de conducteurs bloqués par un appareil. */
export async function blockedDriverKeys(deviceId, t) {
  if (!validId(deviceId)) return [];
  const rec = await getJson('blocks/' + deviceId + '.json', t);
  return rec && Array.isArray(rec.blocked) ? rec.blocked : [];
}

/* Vérification conducteur d'un appareil, ou celle du compte lié
   (conducteur connecté sur un nouvel appareil via OTP). */
export async function verificationForDevice(deviceId, t) {
  if (!validId(deviceId)) return null;
  const direct = await getJson('verifications/' + deviceId + '.json', t);
  if (direct) return direct;
  const accountId = await accountIdForDevice(deviceId, t);
  if (!accountId) return null;
  const all = await listJson('verifications/', t);
  return all.find((v) => v.account_id && v.account_id === accountId) || null;
}

/* ---------- Lot 3 : géolocalisation / sécurité des trajets ---------- */

/* Coordonnées des villes et quartiers connus (reprises de PLACE_COORDS
   dans app.js — garder les deux tables alignées). */
export const PLACE_COORDS = {
  'Conakry': [9.51, -13.71], 'Kindia': [10.06, -12.85], 'Mamou': [10.38, -12.09],
  'Labé': [11.32, -12.28], 'Kankan': [10.38, -9.31], 'Nzérékoré': [7.75, -8.82],
  'Boké': [10.94, -14.30], 'Faranah': [10.04, -13.57], 'Siguiri': [9.51, -9.17],
  'Coyah': [9.71, -13.38], 'Dubréka': [9.79, -13.52],
  'Kaloum': [9.51, -13.71], 'Dixinn': [9.54, -13.68], 'Ratoma': [9.62, -13.62],
  'Matam': [9.55, -13.67], 'Matoto': [9.57, -13.64], 'Kipé': [9.59, -13.65],
  'Taouyah': [9.56, -13.66], 'Lambanyi': [9.62, -13.60], 'Cosa': [9.60, -13.63],
  'Hamdallaye': [9.59, -13.66], 'Bambéto': [9.60, -13.61], 'Kaporo': [9.61, -13.60],
  'Enco 5': [9.60, -13.60], 'Sangoyah': [9.58, -13.61], 'Nongo': [9.63, -13.60],
  'Sonfonia': [9.63, -13.58], 'Kagbélen': [9.65, -13.57], 'Madina': [9.56, -13.67],
  'Bonfi': [9.53, -13.68], 'Coléah': [9.53, -13.69],
};

export function placeCoords(name) {
  const c = PLACE_COORDS[name];
  return c ? { lat: c[0], lng: c[1] } : null;
}

/* Nombre fini strict (refuse booléens, chaînes vides, null). */
export function finiteNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/* Boîte Guinée : lat 7..13, lng -15.5..-7.5.
   Version élargie (position GPS du conducteur, frontières proches) :
   lat 6..14, lng -16.5..-6.5. */
export function validGuineaCoords(lat, lng, expanded) {
  const la = finiteNumber(lat);
  const ln = finiteNumber(lng);
  if (la === null || ln === null) return null;
  const box = expanded
    ? { latMin: 6, latMax: 14, lngMin: -16.5, lngMax: -6.5 }
    : { latMin: 7, latMax: 13, lngMin: -15.5, lngMax: -7.5 };
  if (la < box.latMin || la > box.latMax || ln < box.lngMin || ln > box.lngMax) return null;
  return { lat: la, lng: ln };
}

/* Coordonnées de rendez-vous d'un trajet : celles stockées, sinon
   celles du lieu de départ connu, sinon null/null. */
export function meetingCoords(ride) {
  if (!ride) return { lat: null, lng: null };
  const stored = validGuineaCoords(ride.meeting_lat, ride.meeting_lng, true);
  if (stored) return stored;
  const from = placeCoords(ride.from);
  return from || { lat: null, lng: null };
}

/* Coordonnées de destination : stockées, sinon table des lieux connus. */
export function destCoords(ride) {
  if (!ride) return { lat: null, lng: null };
  const stored = validGuineaCoords(ride.dest_lat, ride.dest_lng, true);
  if (stored) return stored;
  const to = placeCoords(ride.to);
  return to || { lat: null, lng: null };
}

/* Code de rendez-vous passager : 4 chiffres, généré par le serveur,
   montré uniquement au passager propriétaire de la réservation. */
export function newMeetingCode() {
  return String(randomInt(0, 10000)).padStart(4, '0');
}

/* Distance haversine en km entre deux points {lat,lng}. */
export function haversineKm(a, b) {
  if (!a || !b) return null;
  const R = 6371;
  const dLat = (b.lat - a.lat) * Math.PI / 180;
  const dLng = (b.lng - a.lng) * Math.PI / 180;
  const s = Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180) *
    Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

/* Distance (km) d'un point au segment a→b, projection locale simple
   (équirectangulaire autour du point — suffisant à l'échelle guinéenne). */
export function pointToSegmentKm(p, a, b) {
  if (!p || !a || !b) return null;
  const kx = 111.32 * Math.cos(p.lat * Math.PI / 180);
  const ky = 110.57;
  const px = 0, py = 0;
  const ax = (a.lng - p.lng) * kx, ay = (a.lat - p.lat) * ky;
  const bx = (b.lng - p.lng) * kx, by = (b.lat - p.lat) * ky;
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx, cy = ay + t * dy;
  return Math.hypot(px - cx, py - cy);
}

/* Position conducteur encore fraîche (< 10 min) ou null. */
export const LOCATION_FRESH_MS = 10 * 60 * 1000;
export function freshLocation(ride, nowMs) {
  if (!ride || !ride.location_sharing || !ride.driver_location) return null;
  const loc = ride.driver_location;
  const coords = validGuineaCoords(loc.lat, loc.lng, true);
  if (!coords) return null;
  const at = Date.parse(loc.at || '');
  if (!Number.isFinite(at) || (nowMs || Date.now()) - at > LOCATION_FRESH_MS) return null;
  const accuracy = finiteNumber(loc.accuracy);
  return { lat: coords.lat, lng: coords.lng,
    accuracy: accuracy === null ? null : accuracy, at: loc.at };
}

/* Alertes simples pendant le trajet (in_progress uniquement) :
   - stopped_long : position actuelle à < 50 m de l'ancre prev_location
     posée il y a plus de 10 minutes (arrêt prolongé) ;
   - deviation : distance au segment rendez-vous→destination supérieure
     à max(2 km, 25 % de la longueur du segment). */
export function tripAlerts(ride, nowMs) {
  const alerts = { stopped_long: false, deviation: false };
  if (!ride || ride.trip_status !== 'in_progress' || !ride.driver_location) return alerts;
  const cur = validGuineaCoords(ride.driver_location.lat, ride.driver_location.lng, true);
  if (!cur) return alerts;
  const prev = ride.prev_location;
  if (prev) {
    const prevCoords = validGuineaCoords(prev.lat, prev.lng, true);
    const prevAt = Date.parse(prev.at || '');
    const curAt = Date.parse(ride.driver_location.at || '');
    if (prevCoords && Number.isFinite(prevAt) && Number.isFinite(curAt) &&
        curAt - prevAt > LOCATION_FRESH_MS) {
      const d = haversineKm(prevCoords, cur);
      if (d !== null && d < 0.05) alerts.stopped_long = true;
    }
  }
  const meeting = meetingCoords(ride);
  const dest = destCoords(ride);
  if (meeting.lat !== null && dest.lat !== null) {
    const segLen = haversineKm(meeting, dest);
    const dist = pointToSegmentKm(cur, meeting, dest);
    if (segLen !== null && dist !== null &&
        dist > Math.max(2, 0.25 * segLen)) {
      alerts.deviation = true;
    }
  }
  return alerts;
}

/* Supprime toute position partagée d'un trajet (fin, annulation, arrêt). */
export function clearRideLocation(ride) {
  if (!ride) return ride;
  ride.location_sharing = false;
  delete ride.driver_location;
  delete ride.prev_location;
  return ride;
}


/* ---------- Lot 5 : comptes admin, rôles, sessions ----------
   Rôles : super_admin (tout), moderator (décisions, signalements,
   blocages, annulations), support (lecture seule, données masquées).
   Comptes stockés admin-users/<id>.json, mot de passe haché scrypt
   (jamais en clair), sessions admin-sessions/<empreinte>.json,
   expiration 12 h. Le code admin historique (ADMIN_CODE) reste un
   moyen de secours super-admin documenté : il sert à créer le premier
   compte puis ne doit plus être l'usage quotidien. */
export const ADMIN_ROLES = ['super_admin', 'moderator', 'support'];
export const ADMIN_SESSION_MS = 12 * 60 * 60 * 1000;

export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(String(password), salt, 64).toString('hex');
  return { salt, hash, algo: 'scrypt' };
}

export function passwordOk(password, rec) {
  if (!rec || !rec.salt || !rec.hash) return false;
  try {
    const hash = scryptSync(String(password), rec.salt, 64);
    const expected = Buffer.from(rec.hash, 'hex');
    return hash.length === expected.length && timingSafeEqual(hash, expected);
  } catch (e) { return false; }
}

/* Acteur admin de la requête : session de compte, ou code de secours.
   Renvoie {id, username, role, via} ou null. Ne répond pas. */
export async function resolveAdminActor(req, t) {
  const tok = req.headers && req.headers['x-admin-session'];
  if (typeof tok === 'string' && tok.length >= 32) {
    const sess = await getJson('admin-sessions/' + hashSecret(tok) + '.json', t);
    if (sess && sess.admin_id &&
        !(sess.expires_at && sess.expires_at < new Date().toISOString())) {
      const user = await getJson('admin-users/' + sess.admin_id + '.json', t);
      if (user && user.active !== false && ADMIN_ROLES.includes(user.role)) {
        return { id: user.id, username: user.username, role: user.role, via: 'session' };
      }
    }
    return null;
  }
  if (adminOk(req)) {
    return { id: 'legacy-code', username: 'code-de-secours', role: 'super_admin', via: 'legacy_code' };
  }
  return null;
}

/* Exige un acteur admin avec un rôle autorisé. Répond 401 (non connecté
   ou session expirée) ou 403 (rôle insuffisant) et renvoie null ;
   sinon renvoie l'acteur. Frein anti-force-brute partagé avec le code. */
export async function requireAdminRole(req, res, t, roles) {
  const ip = clientIp(req);
  const now = Date.now();
  const rec = adminFailures.get(ip);
  if (rec && rec.count >= 5 && now - rec.first < 10 * 60 * 1000) {
    send(res, 429, { ok: false, error: 'Trop de tentatives. Réessayez dans quelques minutes.' });
    return null;
  }
  const actor = await resolveAdminActor(req, t);
  if (!actor) {
    if (!rec || now - rec.first >= 10 * 60 * 1000) adminFailures.set(ip, { count: 1, first: now });
    else rec.count += 1;
    send(res, 401, { ok: false, error: 'Connexion admin requise ou session expirée.', code: 'admin_auth_required' });
    return null;
  }
  adminFailures.delete(ip);
  if (roles && !roles.includes(actor.role)) {
    send(res, 403, { ok: false, error: 'Votre rôle (' + actor.role + ') ne permet pas cette action.', code: 'admin_role_forbidden' });
    return null;
  }
  return actor;
}

export function maskPhone(phone) {
  const s = String(phone || '');
  if (s.length <= 4) return s ? '•••' : '';
  return s.slice(0, 4) + '•••' + s.slice(-2);
}

/* Blocage plateforme d'un appareil (décision admin motivée, Lot 5) :
   bans/<device_id>.json. Un appareil bloqué ne peut ni publier ni
   réserver. Le déblocage conserve la trace (active:false). */
export async function activeBan(deviceId, t) {
  if (!validId(deviceId)) return null;
  const ban = await getJson('bans/' + deviceId + '.json', t);
  return ban && ban.active ? ban : null;
}

/* Paramètres plateforme administrables (Lot 5) : corridors de lancement
   (affichage/pilotage), limite de réservations actives par passager.
   Valeurs par défaut sûres si rien n'est enregistré. */
export const DEFAULT_SETTINGS = {
  corridors: ['Kipé → Kaloum', 'Bambéto → Matoto', 'Conakry → Kindia'],
  max_active_bookings: 10,
};
export async function platformSettings(t) {
  const saved = await getJson('settings/platform.json', t).catch(() => null);
  const out = { ...DEFAULT_SETTINGS };
  if (saved && Array.isArray(saved.corridors)) {
    out.corridors = saved.corridors.filter((c) => typeof c === 'string').slice(0, 20);
  }
  if (saved && Number.isInteger(saved.max_active_bookings) &&
      saved.max_active_bookings >= 1 && saved.max_active_bookings <= 20) {
    out.max_active_bookings = saved.max_active_bookings;
  }
  return out;
}

/* État d'assurance affichable (Lot 5), sans promesse de couverture :
   - verified_document : document d'assurance approuvé par l'admin et
     non expiré (contrôle documentaire, pas une garantie Yaaden) ;
   - declared : dates déclarées, document non encore approuvé ;
   - expired : date déclarée dépassée ;
   - missing : rien de déclaré. */
export function insuranceStatus(verif) {
  if (!verif) return 'missing';
  const expiry = verif.insurance_expiry;
  const doc = verif.documents && verif.documents.insurance;
  if (validDateISO(expiry) && expiry < todayISO()) return 'expired';
  if (doc && doc.status === 'approved' && validDateISO(expiry)) return 'verified_document';
  if (validDateISO(expiry) || verif.insurance_company) return 'declared';
  return 'missing';
}
