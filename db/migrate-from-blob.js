#!/usr/bin/env node
// Yaaden — migration Blob JSON → Postgres (Lot 2, NON activée).
//
// Lit les objets JSON du magasin Blob privé (BLOB_READ_WRITE_TOKEN) et
// les insère dans Postgres (DATABASE_URL) de façon idempotente
// (ON CONFLICT DO NOTHING) : relancer le script ne crée pas de doublons.
//
// Usage :
//   node db/migrate-from-blob.js --dry-run [--input fixture.json]
//     → compte ce qui serait migré, sans base ni réseau (fixture locale
//       optionnelle : objet {rides:[...], bookings:[...], ...}).
//   BLOB_READ_WRITE_TOKEN=... DATABASE_URL=postgres://... \
//     node db/migrate-from-blob.js
//     → migration réelle (requiert le paquet `pg`, importé dynamiquement :
//       npm i pg — à faire seulement le jour de l'activation).
//
// Préfixe Blob → table :
//   accounts/<id>.json        → accounts   (otp/ et by-phone/ ignorés)
//   devices/<id>.json         → devices
//   sessions/<hash>.json      → sessions
//   verifications/<id>.json   → driver_profiles + driver_documents + vehicles
//   rides/<id>.json           → rides
//   bookings/<id>.json        → bookings
//   reports/<id>.json         → reports
//   blocks/<device>.json      → blocks (une ligne par clé bloquée)
//   ratings/<booking>.json    → ratings
//   audit/<id>.json           → audit_log
import { readFile } from 'node:fs/promises';

const args = process.argv.slice(2);
const DRY_RUN = args.includes('--dry-run');
const inputIdx = args.indexOf('--input');
const INPUT = inputIdx >= 0 ? args[inputIdx + 1] : null;

const PREFIXES = ['accounts/', 'devices/', 'sessions/', 'verifications/',
  'rides/', 'bookings/', 'reports/', 'blocks/', 'ratings/', 'audit/'];

/* ---------- Lecture des sources ---------- */
async function readFromFixture(path) {
  const raw = JSON.parse(await readFile(path, 'utf8'));
  const byPrefix = {};
  for (const prefix of PREFIXES) {
    const key = prefix.replace('/', '');
    byPrefix[prefix] = Array.isArray(raw[key]) ? raw[key] : [];
  }
  return byPrefix;
}

async function readFromBlob() {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) {
    throw new Error('BLOB_READ_WRITE_TOKEN manquant (ou utilisez --dry-run --input fixture.json).');
  }
  let blob;
  try {
    blob = await import('@vercel/blob');
  } catch {
    throw new Error('Paquet @vercel/blob introuvable : lancez le script depuis le projet Yaaden (npm i).');
  }
  const byPrefix = {};
  for (const prefix of PREFIXES) {
    const items = [];
    let cursor;
    let hasMore = true;
    let guard = 0;
    while (hasMore && guard < 100) {
      guard += 1;
      const page = await blob.list({ prefix, limit: 100, cursor, token });
      for (const item of page.blobs) {
        if (item.pathname.includes('/otp/') || item.pathname.includes('/by-phone/')) continue;
        const result = await blob.get(item.pathname, { access: 'private', token, useCache: false });
        const text = await new Response(result.stream).text();
        try {
          const obj = JSON.parse(text);
          obj._pathname = item.pathname;
          items.push(obj);
        } catch { /* objet illisible : ignoré, compté plus bas si besoin */ }
      }
      hasMore = page.hasMore;
      cursor = page.cursor;
    }
    byPrefix[prefix] = items;
  }
  return byPrefix;
}

/* ---------- Compteurs (dry-run) ---------- */
function countRows(byPrefix) {
  const counts = {};
  counts.accounts = byPrefix['accounts/'].filter((a) => a && a.id && a.phone).length;
  counts.devices = byPrefix['devices/'].length;
  counts.sessions = byPrefix['sessions/'].length;
  counts.driver_profiles = byPrefix['verifications/'].length;
  counts.driver_documents = byPrefix['verifications/']
    .reduce((n, v) => n + (v.documents ? Object.keys(v.documents).length : 0), 0);
  counts.vehicles = byPrefix['verifications/']
    .filter((v) => v.vehicle_brand || v.vehicle_model || v.vehicle_color || v.vehicle_seats).length;
  counts.rides = byPrefix['rides/'].length;
  counts.bookings = byPrefix['bookings/'].length;
  counts.reports = byPrefix['reports/'].length;
  counts.blocks = byPrefix['blocks/']
    .reduce((n, b) => n + (Array.isArray(b.blocked) ? b.blocked.length : 0), 0);
  counts.ratings = byPrefix['ratings/'].length;
  counts.audit_log = byPrefix['audit/'].length;
  return counts;
}

/* ---------- Insertion Postgres (idempotente) ---------- */
async function insertAll(byPrefix) {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL manquant : migration réelle impossible (voir db/README.md).');
  }
  let pg;
  try {
    pg = await import('pg');
  } catch {
    throw new Error('Paquet `pg` absent : npm i pg (à faire seulement le jour de l’activation).');
  }
  const client = new pg.default.Client({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_SSL === 'disable' ? false : { rejectUnauthorized: false },
  });
  await client.connect();
  const inserted = {};
  const run = async (table, sql, values) => {
    const res = await client.query(sql, values);
    inserted[table] = (inserted[table] || 0) + res.rowCount;
  };
  try {
    await client.query('BEGIN');
    for (const a of byPrefix['accounts/']) {
      if (!a.id || !a.phone) continue;
      await run('accounts',
        `INSERT INTO accounts (id, phone, name, phone_verified_at, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
        [a.id, a.phone, a.name || '', a.phone_verified_at || null,
         a.created_at || new Date().toISOString(), a.updated_at || a.created_at || new Date().toISOString()]);
    }
    for (const d of byPrefix['devices/']) {
      if (!d.device_id || !d.secret_hash) continue;
      await run('devices',
        `INSERT INTO devices (device_id, secret_hash, account_id, created_at, linked_at)
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
        [d.device_id, d.secret_hash, d.account_id || null,
         d.created_at || new Date().toISOString(), d.linked_at || null]);
    }
    for (const s of byPrefix['sessions/']) {
      const hash = (s._pathname || '').split('/').pop().replace('.json', '');
      if (!hash || !s.account_id || !s.expires_at) continue;
      await run('sessions',
        `INSERT INTO sessions (token_hash, account_id, device_id, created_at, expires_at)
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
        [hash, s.account_id, s.device_id || null, s.created_at || new Date().toISOString(), s.expires_at]);
    }
    for (const v of byPrefix['verifications/']) {
      await run('driver_profiles',
        `INSERT INTO driver_profiles (driver_id, account_id, driver_name, driver_phone,
           plate, status, license_number, license_expiry, registration_expiry,
           insurance_expiry, submitted_at, decided_at, note)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT DO NOTHING`,
        [v.driver_id, v.account_id || null, v.driver_name, v.driver_phone, v.plate || '',
         v.status || 'pending', v.license_number || '', v.license_expiry || null,
         v.registration_expiry || null, v.insurance_expiry || null,
         v.submitted_at || null, v.decided_at || null, v.note || '']);
      if (v.documents) {
        for (const [doc, info] of Object.entries(v.documents)) {
          await run('driver_documents',
            `INSERT INTO driver_documents (driver_id, document, status, expiry, decided_at)
             VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
            [v.driver_id, doc, (info && info.status) || 'pending',
             (info && info.expiry) || null, (info && info.decided_at) || null]);
        }
      }
      if (v.vehicle_brand || v.vehicle_model || v.vehicle_color || v.vehicle_seats) {
        await run('vehicles',
          `INSERT INTO vehicles (id, driver_id, brand, model, color, seats, plate)
           VALUES ($1,$1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
          [v.driver_id, v.vehicle_brand || '', v.vehicle_model || '',
           v.vehicle_color || '', v.vehicle_seats || null, v.plate || '']);
      }
    }
    for (const r of byPrefix['rides/']) {
      await run('rides',
        `INSERT INTO rides (id, driver_id, account_id, driver_name, driver_phone, plate,
           type, from_place, to_place, ride_date, ride_time, price_gnf, seats, seats_left,
           options, meeting, description, car, status, trip_status, trip_status_at,
           version, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)
         ON CONFLICT DO NOTHING`,
        [r.id, r.driver_id, r.account_id || null, r.driver, r.phone, r.plate || '',
         r.type, r.from, r.to, r.date, r.time, r.price, r.seats,
         r.seats_left ?? r.seats, r.options || [], r.meeting || '', r.desc || '',
         r.car || '', r.status || 'active', r.trip_status || 'idle',
         r.trip_status_at || null, r.version || 1, r.created_at || new Date().toISOString()]);
    }
    for (const b of byPrefix['bookings/']) {
      await run('bookings',
        `INSERT INTO bookings (id, ride_id, passenger_id, account_id, passenger_name,
           passenger_phone, passenger_verified, seats, status, cancelled_reason, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT DO NOTHING`,
        [b.id, b.ride_id, b.passenger_id, b.account_id || null, b.passenger_name,
         b.passenger_phone, !!b.passenger_verified, b.seats, b.status || 'confirmed',
         b.cancelled_reason || null, b.created_at || new Date().toISOString()]);
    }
    for (const r of byPrefix['reports/']) {
      await run('reports',
        `INSERT INTO reports (id, reporter_id, account_id, ride_id, target_driver_key,
           target_name, target_phone, reason, details, status, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT DO NOTHING`,
        [r.id, r.reporter_id, r.account_id || null, r.ride_id || null,
         r.target_driver_key || null, r.target_name || '', r.target_phone || '',
         r.reason, r.details || '', r.status || 'open',
         r.created_at || new Date().toISOString()]);
    }
    for (const b of byPrefix['blocks/']) {
      for (const key of (Array.isArray(b.blocked) ? b.blocked : [])) {
        await run('blocks',
          `INSERT INTO blocks (device_id, blocked_driver_key) VALUES ($1,$2)
           ON CONFLICT DO NOTHING`,
          [b.device_id, key]);
      }
    }
    for (const r of byPrefix['ratings/']) {
      await run('ratings',
        `INSERT INTO ratings (booking_id, ride_id, driver_id, driver_key, passenger_id,
           account_id, first_name, stars, comment, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING`,
        [r.booking_id, r.ride_id, r.driver_id, r.driver_key, r.passenger_id,
         r.account_id || null, r.first_name || 'Passager', r.stars, r.comment || '',
         r.created_at || new Date().toISOString()]);
    }
    for (const a of byPrefix['audit/']) {
      await run('audit_log',
        `INSERT INTO audit_log (id, at, action, details) VALUES ($1,$2,$3,$4)
         ON CONFLICT DO NOTHING`,
        [a.id, a.at || new Date().toISOString(), a.action, JSON.stringify(a.details || {})]);
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    await client.end().catch(() => {});
  }
  return inserted;
}

async function main() {
  const byPrefix = INPUT ? await readFromFixture(INPUT) : await readFromBlob();
  const counts = countRows(byPrefix);
  console.log('Objets lus par table cible :');
  for (const [table, n] of Object.entries(counts)) console.log('  ' + table + ' : ' + n);
  if (DRY_RUN) {
    console.log('DRY-RUN : aucune écriture (ni Blob modifié, ni base touchée).');
    return;
  }
  const inserted = await insertAll(byPrefix);
  console.log('Lignes insérées (les doublons sont ignorés) :');
  for (const [table, n] of Object.entries(inserted)) console.log('  ' + table + ' : ' + n);
  console.log('Migration terminée. Vérifiez les compteurs avant de basculer les API.');
}

main().catch((e) => {
  console.error('ERREUR migration :', e.message);
  process.exit(1);
});
