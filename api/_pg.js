// Yaaden — stockage Postgres (Neon) : mêmes objets JSON que le magasin
// Blob, rangés dans les tables relationnelles de db/schema.sql avec une
// colonne `data` JSONB qui conserve l'objet exact (réponses API inchangées).
// Les colonnes typées portent les contraintes : unicité anti-doublon des
// réservations, places, statuts. La réservation se fait en transaction
// avec verrou de ligne sur le trajet (dernière place garantie).
// Activation : DATA_BACKEND=postgres + DATABASE_URL (Vercel). Retour
// arrière : DATA_BACKEND=blob (le Blob reste intact comme sauvegarde).
import pg from 'pg';
import { AsyncLocalStorage } from 'node:async_hooks';

const { Pool } = pg;

let pool = null;
const txContext = new AsyncLocalStorage();

export function pgEnabled() {
  return process.env.DATA_BACKEND === 'postgres' && !!process.env.DATABASE_URL;
}

function getPool() {
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.DATABASE_SSL === 'disable'
        ? false
        : { rejectUnauthorized: false },
      max: Number(process.env.PG_POOL_MAX) || 5,
    });
  }
  return pool;
}

async function query(sql, params) {
  const client = txContext.getStore();
  if (client) return client.query(sql, params);
  return getPool().query(sql, params);
}

/* ---------- Schéma (idempotent, appliqué une fois par instance) ---------- */
const DDL = `
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY, phone TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT '', phone_verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb);
CREATE TABLE IF NOT EXISTS devices (
  device_id TEXT PRIMARY KEY, secret_hash TEXT NOT NULL,
  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), linked_at TIMESTAMPTZ,
  data JSONB NOT NULL DEFAULT '{}'::jsonb);
CREATE INDEX IF NOT EXISTS idx_devices_account ON devices(account_id);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  device_id TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  data JSONB NOT NULL DEFAULT '{}'::jsonb);
CREATE INDEX IF NOT EXISTS idx_sessions_account ON sessions(account_id);
CREATE TABLE IF NOT EXISTS otp_codes (
  phone_hash TEXT PRIMARY KEY, code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  data JSONB NOT NULL DEFAULT '{}'::jsonb);
CREATE TABLE IF NOT EXISTS driver_profiles (
  driver_id TEXT PRIMARY KEY,
  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  driver_name TEXT NOT NULL, driver_phone TEXT NOT NULL,
  plate TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','verified','rejected')),
  license_number TEXT NOT NULL DEFAULT '', license_expiry DATE,
  registration_expiry DATE, insurance_expiry DATE,
  submitted_at TIMESTAMPTZ, decided_at TIMESTAMPTZ,
  note TEXT NOT NULL DEFAULT '',
  data JSONB NOT NULL DEFAULT '{}'::jsonb);
CREATE INDEX IF NOT EXISTS idx_driver_profiles_account ON driver_profiles(account_id);
CREATE INDEX IF NOT EXISTS idx_driver_profiles_status ON driver_profiles(status);
CREATE TABLE IF NOT EXISTS driver_documents (
  driver_id TEXT NOT NULL REFERENCES driver_profiles(driver_id) ON DELETE CASCADE,
  document TEXT NOT NULL CHECK (document IN ('identity','license','registration','insurance')),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('missing','pending','approved','rejected')),
  expiry DATE, decided_at TIMESTAMPTZ,
  PRIMARY KEY (driver_id, document));
CREATE TABLE IF NOT EXISTS vehicles (
  id TEXT PRIMARY KEY,
  driver_id TEXT NOT NULL REFERENCES driver_profiles(driver_id) ON DELETE CASCADE,
  brand TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '',
  seats INTEGER CHECK (seats IS NULL OR (seats >= 1 AND seats <= 12)),
  plate TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS idx_vehicles_driver ON vehicles(driver_id);
CREATE TABLE IF NOT EXISTS rides (
  id TEXT PRIMARY KEY, driver_id TEXT NOT NULL,
  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  driver_name TEXT NOT NULL, driver_phone TEXT NOT NULL,
  plate TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL CHECK (type IN ('ville','inter')),
  from_place TEXT NOT NULL, to_place TEXT NOT NULL,
  ride_date DATE NOT NULL, ride_time TEXT NOT NULL,
  price_gnf INTEGER NOT NULL CHECK (price_gnf >= 1000 AND price_gnf <= 2000000),
  seats INTEGER NOT NULL CHECK (seats >= 1 AND seats <= 8),
  seats_left INTEGER NOT NULL CHECK (seats_left >= 0),
  options TEXT[] NOT NULL DEFAULT '{}',
  meeting TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '',
  car TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','cancelled')),
  trip_status TEXT NOT NULL DEFAULT 'idle'
    CHECK (trip_status IN ('idle','arriving','arrived','in_progress','finished','completed')),
  trip_status_at TIMESTAMPTZ, version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  CHECK (from_place <> to_place), CHECK (seats_left <= seats));
CREATE INDEX IF NOT EXISTS idx_rides_search ON rides(type, from_place, to_place, ride_date) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_rides_driver ON rides(driver_id, ride_date);
CREATE INDEX IF NOT EXISTS idx_rides_account ON rides(account_id);
CREATE TABLE IF NOT EXISTS bookings (
  id TEXT PRIMARY KEY,
  ride_id TEXT NOT NULL REFERENCES rides(id) ON DELETE CASCADE,
  passenger_id TEXT NOT NULL,
  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  passenger_name TEXT NOT NULL, passenger_phone TEXT NOT NULL,
  passenger_verified BOOLEAN NOT NULL DEFAULT FALSE,
  seats INTEGER NOT NULL CHECK (seats >= 1 AND seats <= 8),
  status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','cancelled')),
  cancelled_reason TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb);
CREATE UNIQUE INDEX IF NOT EXISTS uq_bookings_passenger_ride
  ON bookings(passenger_id, ride_id) WHERE status = 'confirmed';
CREATE UNIQUE INDEX IF NOT EXISTS uq_bookings_account_ride
  ON bookings(account_id, ride_id) WHERE status = 'confirmed' AND account_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_bookings_ride ON bookings(ride_id, status);
CREATE INDEX IF NOT EXISTS idx_bookings_passenger ON bookings(passenger_id, status);
CREATE INDEX IF NOT EXISTS idx_bookings_account ON bookings(account_id, status);
CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY, reporter_id TEXT NOT NULL,
  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  ride_id TEXT REFERENCES rides(id) ON DELETE SET NULL,
  target_driver_key TEXT, target_name TEXT NOT NULL DEFAULT '',
  target_phone TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb);
CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status, created_at DESC);
CREATE TABLE IF NOT EXISTS blocks (
  device_id TEXT NOT NULL, blocked_driver_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (device_id, blocked_driver_key));
CREATE TABLE IF NOT EXISTS ratings (
  booking_id TEXT PRIMARY KEY REFERENCES bookings(id) ON DELETE CASCADE,
  ride_id TEXT NOT NULL REFERENCES rides(id) ON DELETE CASCADE,
  driver_id TEXT NOT NULL, driver_key TEXT NOT NULL,
  passenger_id TEXT NOT NULL,
  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  first_name TEXT NOT NULL DEFAULT 'Passager',
  stars INTEGER NOT NULL CHECK (stars >= 1 AND stars <= 5),
  comment TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb);
CREATE INDEX IF NOT EXISTS idx_ratings_driver ON ratings(driver_id);
CREATE INDEX IF NOT EXISTS idx_ratings_driver_key ON ratings(driver_key);
CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY, at TIMESTAMPTZ NOT NULL DEFAULT now(),
  action TEXT NOT NULL, details JSONB NOT NULL DEFAULT '{}'::jsonb,
  data JSONB NOT NULL DEFAULT '{}'::jsonb);
CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_log(at DESC);
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY, device_id TEXT NOT NULL,
  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  type TEXT NOT NULL DEFAULT 'info', title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '', url TEXT NOT NULL DEFAULT '/',
  ride_id TEXT REFERENCES rides(id) ON DELETE SET NULL,
  booking_id TEXT REFERENCES bookings(id) ON DELETE SET NULL,
  dedupe_key TEXT, read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb);
CREATE INDEX IF NOT EXISTS idx_notifications_device ON notifications(device_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_account ON notifications(account_id, created_at DESC);
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY, device_id TEXT NOT NULL,
  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  endpoint TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb);
CREATE INDEX IF NOT EXISTS idx_push_subs_device ON push_subscriptions(device_id);
CREATE INDEX IF NOT EXISTS idx_push_subs_account ON push_subscriptions(account_id);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  booking_id TEXT REFERENCES bookings(id) ON DELETE SET NULL,
  ride_id TEXT REFERENCES rides(id) ON DELETE SET NULL,
  sender_role TEXT NOT NULL CHECK (sender_role IN ('driver','passenger','system')),
  sender_name TEXT NOT NULL DEFAULT '', text TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb);
CREATE INDEX IF NOT EXISTS idx_messages_booking ON messages(booking_id, created_at);
ALTER TABLE reports ADD COLUMN IF NOT EXISTS booking_id TEXT REFERENCES bookings(id) ON DELETE SET NULL;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'unpaid';
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS payment_method TEXT NOT NULL DEFAULT 'cash';
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS payment_amount_gnf INTEGER;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS payment_price_per_seat_gnf INTEGER;
ALTER TABLE driver_profiles ADD COLUMN IF NOT EXISTS insurance_company TEXT NOT NULL DEFAULT '';
ALTER TABLE driver_profiles ADD COLUMN IF NOT EXISTS insurance_policy_number TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS kv_store (
  pathname TEXT PRIMARY KEY, data JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
`;

let schemaReady = null;
export function ensureSchema() {
  if (!schemaReady) {
    schemaReady = (async () => {
      const client = await getPool().connect();
      try {
        await client.query('SELECT pg_advisory_lock(727001)');
        await client.query(DDL);
      } finally {
        await client.query('SELECT pg_advisory_unlock(727001)').catch(() => {});
        client.release();
      }
    })().catch((e) => { schemaReady = null; throw e; });
  }
  return schemaReady;
}

/* ---------- Transactions ---------- */
/* Effets de bord différés (Lot 4 : notifications, messages système) :
   enregistrés pendant une transaction, exécutés après le COMMIT, hors
   transaction — un envoi push lent ne doit jamais tenir le verrou du
   trajet, et la notification ne doit pas exister si la réservation
   échoue (ROLLBACK = file jetée). */
const deferredByClient = new WeakMap();

export function inTransaction() {
  return !!txContext.getStore();
}

export function deferAfterCommit(fn) {
  const client = txContext.getStore();
  if (!client) return false;
  const queue = deferredByClient.get(client) || [];
  queue.push(fn);
  deferredByClient.set(client, queue);
  return true;
}

export async function withTransaction(fn) {
  await ensureSchema();
  const client = await getPool().connect();
  let result;
  let queue = [];
  try {
    await client.query('BEGIN');
    result = await txContext.run(client, fn);
    await client.query('COMMIT');
    queue = deferredByClient.get(client) || [];
    deferredByClient.delete(client);
  } catch (e) {
    deferredByClient.delete(client);
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  /* Après COMMIT et libération de la connexion : notifications/messages
     système, sans tenir ni le verrou ni une connexion du pool. Petite
     pause d'abord : laisser une transaction concurrente (dernière place)
     se terminer sans entrelacer ses requêtes avec celles des
     notifications — la réponse au client est déjà partie. */
  if (queue.length) await new Promise((r) => setTimeout(r, 300));
  for (const task of queue) {
    try { await task(); } catch (e) {
      console.error('pg: effet différé impossible', e && e.message);
    }
  }
  return result;
}

/* Verrou exclusif sur la ligne du trajet (à appeler en transaction) :
   sérialise les réservations/annulations concurrentes sur ce trajet.
   Renvoie l'objet trajet ou null. */
export async function lockRide(rideId) {
  await ensureSchema();
  const r = await query('SELECT data FROM rides WHERE id = $1 FOR UPDATE', [rideId]);
  return r.rows.length ? r.rows[0].data : null;
}

export async function lockBooking(bookingId) {
  await ensureSchema();
  const r = await query('SELECT data FROM bookings WHERE id = $1 FOR UPDATE', [bookingId]);
  return r.rows.length ? r.rows[0].data : null;
}

/* ---------- Correspondance chemins Blob → tables ---------- */
const TABLES = {
  'accounts/': { table: 'accounts', pk: 'id' },
  'devices/': { table: 'devices', pk: 'device_id' },
  'sessions/': { table: 'sessions', pk: 'token_hash' },
  'verifications/': { table: 'driver_profiles', pk: 'driver_id' },
  'rides/': { table: 'rides', pk: 'id' },
  'bookings/': { table: 'bookings', pk: 'id' },
  'reports/': { table: 'reports', pk: 'id' },
  'ratings/': { table: 'ratings', pk: 'booking_id' },
  'audit/': { table: 'audit_log', pk: 'id' },
  'notifications/': { table: 'notifications', pk: 'id' },
  'push-subs/': { table: 'push_subscriptions', pk: 'id' },
  'messages/': { table: 'messages', pk: 'id' },
};

function parsePath(pathname) {
  if (pathname.startsWith('accounts/otp/')) {
    return { table: 'otp_codes', pk: 'phone_hash',
      key: pathname.slice('accounts/otp/'.length).replace(/\.json$/, '') };
  }
  if (pathname.startsWith('accounts/by-phone/')) return { kv: true };
  if (pathname.startsWith('blocks/')) {
    return { blocks: true,
      key: pathname.slice('blocks/'.length).replace(/\.json$/, '') };
  }
  for (const [prefix, def] of Object.entries(TABLES)) {
    if (pathname.startsWith(prefix)) {
      return { ...def, key: pathname.slice(prefix.length).replace(/\.json$/, '') };
    }
  }
  return { kv: true };
}

const ts = (v) => v || new Date().toISOString();
const dateOrNull = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : null);

/* Colonnes typées extraites de l'objet JSON, par table. */
function typedColumns(table, key, o) {
  switch (table) {
    case 'accounts': return {
      id: o.id || key, phone: o.phone, name: o.name || '',
      phone_verified_at: o.phone_verified_at || null,
      created_at: ts(o.created_at),
      updated_at: o.updated_at || ts(o.created_at) };
    case 'devices': return {
      device_id: o.device_id || key, secret_hash: o.secret_hash,
      account_id: o.account_id || null, created_at: ts(o.created_at),
      linked_at: o.linked_at || null };
    case 'sessions': return {
      token_hash: key, account_id: o.account_id,
      device_id: o.device_id || null, created_at: ts(o.created_at),
      expires_at: o.expires_at };
    case 'otp_codes': return {
      phone_hash: key, code_hash: o.code_hash,
      attempts: o.attempts || 0, created_at: ts(o.created_at),
      expires_at: o.expires_at };
    case 'driver_profiles': return {
      driver_id: o.driver_id || key, account_id: o.account_id || null,
      driver_name: o.driver_name || '', driver_phone: o.driver_phone || '',
      plate: o.plate || '', status: o.status || 'pending',
      license_number: o.license_number || '',
      license_expiry: dateOrNull(o.license_expiry),
      registration_expiry: dateOrNull(o.registration_expiry),
      insurance_expiry: dateOrNull(o.insurance_expiry),
      submitted_at: o.submitted_at || null,
      decided_at: o.decided_at || null, note: o.note || '' };
    case 'rides': return {
      id: o.id || key, driver_id: o.driver_id,
      account_id: o.account_id || null, driver_name: o.driver,
      driver_phone: o.phone, plate: o.plate || '', type: o.type,
      from_place: o.from, to_place: o.to, ride_date: o.date,
      ride_time: o.time, price_gnf: o.price, seats: o.seats,
      seats_left: Math.min(o.seats, Math.max(0, o.seats_left ?? o.seats)),
      options: o.options || [], meeting: o.meeting || '',
      description: o.desc || '', car: o.car || '',
      status: o.status || 'active', trip_status: o.trip_status || 'idle',
      trip_status_at: o.trip_status_at || null,
      version: o.version || 1, created_at: ts(o.created_at) };
    case 'bookings': return {
      id: o.id || key, ride_id: o.ride_id, passenger_id: o.passenger_id,
      account_id: o.account_id || null,
      passenger_name: o.passenger_name, passenger_phone: o.passenger_phone,
      passenger_verified: !!o.passenger_verified, seats: o.seats,
      status: o.status || 'confirmed',
      cancelled_reason: o.cancelled_reason || null,
      payment_status: (o.payment && o.payment.status) || 'unpaid',
      payment_method: (o.payment && o.payment.method) || 'cash',
      payment_amount_gnf: (o.payment && o.payment.amount_gnf) || null,
      payment_price_per_seat_gnf:
        (o.payment && o.payment.price_per_seat_gnf) || null,
      created_at: ts(o.created_at) };
    case 'reports': return {
      id: o.id || key, reporter_id: o.reporter_id,
      account_id: o.account_id || null, ride_id: o.ride_id || null,
      booking_id: o.booking_id || null,
      target_driver_key: o.target_driver_key || null,
      target_name: o.target_name || '', target_phone: o.target_phone || '',
      reason: o.reason || '', details: o.details || '',
      status: o.status || 'open', created_at: ts(o.created_at) };
    case 'ratings': return {
      booking_id: o.booking_id || key, ride_id: o.ride_id,
      driver_id: o.driver_id, driver_key: o.driver_key,
      passenger_id: o.passenger_id, account_id: o.account_id || null,
      first_name: o.first_name || 'Passager', stars: o.stars,
      comment: o.comment || '', created_at: ts(o.created_at) };
    case 'notifications': return {
      id: o.id || key, device_id: o.device_id,
      account_id: o.account_id || null, type: o.type || 'info',
      title: o.title || '', body: o.body || '', url: o.url || '/',
      ride_id: o.ride_id || null, booking_id: o.booking_id || null,
      dedupe_key: o.dedupe_key || null, read_at: o.read_at || null,
      created_at: ts(o.created_at) };
    case 'push_subscriptions': return {
      id: o.id || key, device_id: o.device_id,
      account_id: o.account_id || null, endpoint: o.endpoint,
      created_at: ts(o.created_at),
      updated_at: o.updated_at || ts(o.created_at) };
    case 'messages': return {
      /* Clé = <booking_id>/<message_id> : unique par fil. */
      id: key, booking_id: o.booking_id || null,
      ride_id: o.ride_id || null,
      sender_role: o.sender_role || 'system',
      sender_name: o.sender_name || '', text: o.text || '',
      created_at: ts(o.created_at) };
    case 'audit_log': return {
      id: o.id || key, at: ts(o.at), action: o.action || '',
      details: JSON.stringify(o.details || {}) };
    default: return {};
  }
}

async function upsert(table, pk, cols, data) {
  const names = [...Object.keys(cols), 'data'];
  const values = [...Object.values(cols), JSON.stringify(data)];
  const placeholders = names.map((_, i) => '$' + (i + 1)).join(',');
  const updates = names.filter((n) => n !== pk)
    .map((n) => `${n} = EXCLUDED.${n}`).join(', ');
  await query(
    `INSERT INTO ${table} (${names.join(',')}) VALUES (${placeholders})
     ON CONFLICT (${pk}) DO UPDATE SET ${updates}`, values);
}

/* Références de compte : un account_id inconnu (ancien objet migré)
   violerait la clé étrangère ; on le neutralise avant écriture. */
async function sanitizeAccountRef(table, cols) {
  if (table !== 'accounts' && 'account_id' in cols && cols.account_id) {
    const r = await query('SELECT 1 FROM accounts WHERE id = $1', [cols.account_id]);
    if (!r.rows.length) cols.account_id = null;
  }
  /* Références trajet/réservation d'objets anciens ou orphelins :
     neutralisées dans les colonnes typées, objet JSON conservé. */
  if ((table === 'reports' || table === 'ratings' ||
       table === 'notifications' || table === 'messages') && cols.ride_id) {
    const r = await query('SELECT 1 FROM rides WHERE id = $1', [cols.ride_id]);
    if (!r.rows.length) cols.ride_id = null;
  }
  if ((table === 'notifications' || table === 'messages' || table === 'reports') && cols.booking_id) {
    const r = await query('SELECT 1 FROM bookings WHERE id = $1', [cols.booking_id]);
    if (!r.rows.length) cols.booking_id = null;
  }
}

async function syncDriverChildren(o) {
  const driverId = o.driver_id;
  if (!driverId) return;
  if (o.documents && typeof o.documents === 'object') {
    for (const [doc, info] of Object.entries(o.documents)) {
      if (!['identity', 'license', 'registration', 'insurance'].includes(doc)) continue;
      await query(
        `INSERT INTO driver_documents (driver_id, document, status, expiry, decided_at)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (driver_id, document) DO UPDATE
           SET status = EXCLUDED.status, expiry = EXCLUDED.expiry,
               decided_at = EXCLUDED.decided_at`,
        [driverId, doc, (info && info.status) || 'pending',
         dateOrNull(info && info.expiry), (info && info.decided_at) || null]);
    }
  }
  if (o.vehicle_brand || o.vehicle_model || o.vehicle_color || o.vehicle_seats) {
    await query(
      `INSERT INTO vehicles (id, driver_id, brand, model, color, seats, plate)
       VALUES ($1,$1,$2,$3,$4,$5,$6)
       ON CONFLICT (id) DO UPDATE SET brand = EXCLUDED.brand,
         model = EXCLUDED.model, color = EXCLUDED.color,
         seats = EXCLUDED.seats, plate = EXCLUDED.plate`,
      [driverId, o.vehicle_brand || '', o.vehicle_model || '',
       o.vehicle_color || '', o.vehicle_seats || null, o.plate || '']);
  }
}

/* ---------- Interface objet (miroir des helpers Blob) ---------- */
export async function pgGetJson(pathname) {
  await ensureSchema();
  const p = parsePath(pathname);
  if (p.kv) {
    const r = await query('SELECT data FROM kv_store WHERE pathname = $1', [pathname]);
    return r.rows.length ? r.rows[0].data : null;
  }
  if (p.blocks) {
    const r = await query(
      'SELECT blocked_driver_key FROM blocks WHERE device_id = $1', [p.key]);
    if (!r.rows.length) return null;
    return { device_id: p.key, blocked: r.rows.map((x) => x.blocked_driver_key) };
  }
  const r = await query(`SELECT data FROM ${p.table} WHERE ${p.pk} = $1`, [p.key]);
  return r.rows.length ? r.rows[0].data : null;
}

export async function pgPutJson(pathname, obj) {
  await ensureSchema();
  const p = parsePath(pathname);
  const clean = { ...obj };
  delete clean._pathname;
  if (p.kv) {
    await query(
      `INSERT INTO kv_store (pathname, data, updated_at) VALUES ($1,$2,now())
       ON CONFLICT (pathname) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
      [pathname, JSON.stringify(clean)]);
    return;
  }
  if (p.blocks) {
    await query('DELETE FROM blocks WHERE device_id = $1', [p.key]);
    for (const key of (Array.isArray(clean.blocked) ? clean.blocked : [])) {
      await query(
        'INSERT INTO blocks (device_id, blocked_driver_key) VALUES ($1,$2) ON CONFLICT DO NOTHING',
        [p.key, key]);
    }
    return;
  }
  const cols = typedColumns(p.table, p.key, clean);
  await sanitizeAccountRef(p.table, cols);
  await upsert(p.table, p.pk, cols, clean);
  if (p.table === 'driver_profiles') await syncDriverChildren(clean);
}

export async function pgDel(pathname) {
  await ensureSchema();
  const p = parsePath(pathname);
  if (p.kv) {
    await query('DELETE FROM kv_store WHERE pathname = $1', [pathname]);
    return;
  }
  if (p.blocks) {
    await query('DELETE FROM blocks WHERE device_id = $1', [p.key]);
    return;
  }
  await query(`DELETE FROM ${p.table} WHERE ${p.pk} = $1`, [p.key]);
}

export async function pgListJson(prefix) {
  await ensureSchema();
  if (prefix === 'blocks/') {
    const r = await query('SELECT device_id, blocked_driver_key FROM blocks');
    const byDevice = {};
    for (const row of r.rows) {
      (byDevice[row.device_id] = byDevice[row.device_id] || []).push(row.blocked_driver_key);
    }
    return Object.entries(byDevice).map(([device_id, blocked]) => ({
      device_id, blocked, _pathname: 'blocks/' + device_id + '.json',
    }));
  }
  let def = TABLES[prefix];
  let subPrefix = null;
  if (!def) {
    for (const [tablePrefix, tableDef] of Object.entries(TABLES)) {
      if (prefix.startsWith(tablePrefix)) {
        def = tableDef;
        subPrefix = prefix.slice(tablePrefix.length);
        break;
      }
    }
  }
  if (!def) {
    const r = await query(
      'SELECT pathname, data FROM kv_store WHERE pathname LIKE $1', [prefix + '%']);
    return r.rows.map((row) => ({ ...row.data, _pathname: row.pathname }));
  }
  const r = subPrefix
    ? await query(
        `SELECT ${def.pk} AS pk, data FROM ${def.table} WHERE ${def.pk} LIKE $1`,
        [subPrefix + '%'])
    : await query(`SELECT ${def.pk} AS pk, data FROM ${def.table}`);
  const tablePrefix = Object.keys(TABLES).find((k) => TABLES[k] === def);
  const out = r.rows.map((row) => ({
    ...row.data, _pathname: tablePrefix + row.pk + '.json',
  }));
  out.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  return out;
}

/* Compteurs par table (migration / vérification, aucun contenu exposé). */
export async function pgCounts() {
  await ensureSchema();
  const tables = ['accounts', 'devices', 'sessions', 'otp_codes',
    'driver_profiles', 'driver_documents', 'vehicles', 'rides',
    'bookings', 'reports', 'blocks', 'ratings', 'audit_log',
    'notifications', 'push_subscriptions', 'messages', 'kv_store'];
  const counts = {};
  for (const table of tables) {
    const r = await query(`SELECT COUNT(*)::int AS n FROM ${table}`);
    counts[table] = r.rows[0].n;
  }
  return counts;
}
