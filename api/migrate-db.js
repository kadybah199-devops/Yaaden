// Yaaden — endpoint TEMPORAIRE de migration Blob → Postgres (Neon).
// Protégé par MIGRATION_TOKEN (variable d'environnement, comparaison à
// temps constant). À retirer du code et de Vercel après la bascule.
// Actions (POST {action}) :
//   counts       : compteurs Blob (dry-run) + compteurs Postgres
//   migrate      : schéma + copie idempotente Blob → Postgres + compteurs
//   concurrency  : test dernière place sur la vraie base + nettoyage
import { list, get } from '@vercel/blob';
import { createHash, timingSafeEqual } from 'node:crypto';
import { send, handleOptions, readBody, rejectOversized } from './_lib.js';
import { ensureSchema, pgPutJson, pgCounts, pgDel } from './_pg.js';

const PREFIXES = ['accounts/', 'devices/', 'sessions/', 'verifications/',
  'rides/', 'bookings/', 'reports/', 'blocks/', 'ratings/', 'audit/'];

function tokenOk(req) {
  const expected = process.env.MIGRATION_TOKEN;
  const given = req.headers['x-migration-token'];
  if (!expected || typeof given !== 'string' || !given) return false;
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

async function readBlobObjects() {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  const byPrefix = {};
  for (const prefix of PREFIXES) {
    const items = [];
    let cursor;
    let hasMore = true;
    let guard = 0;
    while (hasMore && guard < 100) {
      guard += 1;
      const page = await list({ prefix, limit: 100, cursor, token });
      for (const item of page.blobs) {
        const result = await get(item.pathname,
          { access: 'private', token, useCache: false });
        const text = await new Response(result.stream).text();
        try {
          items.push({ pathname: item.pathname, obj: JSON.parse(text) });
        } catch { /* objet illisible ignoré */ }
      }
      hasMore = page.hasMore;
      cursor = page.cursor;
    }
    byPrefix[prefix] = items;
  }
  return byPrefix;
}

function blobCounts(byPrefix) {
  const counts = {};
  for (const [prefix, items] of Object.entries(byPrefix)) {
    counts[prefix.replace('/', '')] = items.length;
  }
  return counts;
}

async function migrate() {
  await ensureSchema();
  const byPrefix = await readBlobObjects();
  const before = blobCounts(byPrefix);
  const written = {};
  const failures = {};
  for (const prefix of PREFIXES) {
    written[prefix] = 0;
    failures[prefix] = 0;
    for (const { pathname, obj } of byPrefix[prefix]) {
      try {
        await pgPutJson(pathname, obj);
        written[prefix] += 1;
      } catch (e) {
        failures[prefix] += 1;
        console.error('migration échec', pathname, e.code || e.message);
      }
    }
  }
  return { blob: before, written, failures, postgres: await pgCounts() };
}

/* Test de concurrence sur la vraie base : conducteur vérifié + trajet
   1 place créés directement, deux réservations simultanées via le
   handler bookings, une seule doit passer. Nettoyage complet ensuite. */
async function concurrencyTest() {
  process.env.DATA_BACKEND = 'postgres';
  const bookings = (await import('./bookings.js')).default;
  const { hashSecret } = await import('./_lib.js');
  const suffix = Date.now().toString(36);
  const driverId = 'neontest-driver-' + suffix;
  const p1 = 'neontest-pass1-' + suffix;
  const p2 = 'neontest-pass2-' + suffix;
  const rideId = 'neontest-ride-' + suffix;
  const secrets = {};
  for (const id of [driverId, p1, p2]) {
    secrets[id] = 'secret-' + id + '-0123456789abcdef';
    await pgPutJson('devices/' + id + '.json', {
      device_id: id, secret_hash: hashSecret(secrets[id]),
      account_id: null, created_at: new Date().toISOString(),
    });
  }
  await pgPutJson('verifications/' + driverId + '.json', {
    driver_id: driverId, driver_name: 'TEST Neon', driver_phone: '620000001',
    plate: 'RC 0001', status: 'verified',
    submitted_at: new Date().toISOString(),
  });
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  await pgPutJson('rides/' + rideId + '.json', {
    id: rideId, created_at: new Date().toISOString(), driver_id: driverId,
    account_id: null, driver: 'TEST Neon', phone: '620000001',
    plate: 'RC 0001', type: 'ville', from: 'Kipé', to: 'Kaloum',
    date: tomorrow, time: '07:30', price: 15000, seats: 1, seats_left: 1,
    version: 1, options: [], meeting: '', desc: '', car: '',
    status: 'active', trip_status: 'idle', trip_status_at: null,
  });
  const call = (pid, name) => new Promise((resolve) => {
    const req = {
      method: 'POST', query: {},
      body: { ride_id: rideId, passenger_id: pid, passenger_name: name,
        passenger_phone: '620000002', seats: 1 },
      headers: { 'x-device-secret': secrets[pid] },
      socket: { remoteAddress: '198.51.100.77' },
    };
    const res = { statusCode: 200, body: null,
      setHeader() {}, status(c) { this.statusCode = c; return this; },
      json(o) { this.body = o; resolve(this); return this; }, end() {} };
    bookings(req, res).catch((e) => resolve({ statusCode: 500, body: { error: e.message } }));
  });
  const [r1, r2] = await Promise.all([call(p1, 'TEST Un'), call(p2, 'TEST Deux')]);
  const statuses = [r1.statusCode, r2.statusCode].sort();
  // Nettoyage : réservations du trajet, trajet, vérification, appareils.
  const { pgListJson } = await import('./_pg.js');
  const allBookings = await pgListJson('bookings/');
  for (const b of allBookings.filter((x) => x.ride_id === rideId)) {
    await pgDel('bookings/' + b.id + '.json');
  }
  await pgDel('rides/' + rideId + '.json');
  await pgDel('verifications/' + driverId + '.json');
  for (const id of [driverId, p1, p2]) await pgDel('devices/' + id + '.json');
  return {
    statuses,
    exactly_one_winner: statuses[0] === 200 && statuses[1] !== 200,
    loser_code: (r1.statusCode === 200 ? r2 : r1).body &&
      (r1.statusCode === 200 ? r2 : r1).body.code || null,
    cleaned: true,
  };
}

export default async function handler(req, res) {
  if (handleOptions(req, res)) return;
  if (rejectOversized(req, res)) return;
  if (!tokenOk(req)) {
    return send(res, 401, { ok: false, error: 'Jeton de migration invalide.' });
  }
  if (req.method !== 'POST') {
    return send(res, 405, { ok: false, error: 'Méthode non autorisée.' });
  }
  const action = readBody(req).action;
  try {
    if (action === 'counts') {
      const byPrefix = await readBlobObjects();
      await ensureSchema();
      return send(res, 200, { ok: true, blob: blobCounts(byPrefix),
        postgres: await pgCounts() });
    }
    if (action === 'migrate') {
      return send(res, 200, { ok: true, ...(await migrate()) });
    }
    if (action === 'concurrency') {
      return send(res, 200, { ok: true, ...(await concurrencyTest()) });
    }
    return send(res, 400, { ok: false, error: 'Action inconnue.' });
  } catch (e) {
    console.error('migrate-db:', e);
    return send(res, 500, { ok: false, error: 'Migration impossible : ' + e.message });
  }
}
