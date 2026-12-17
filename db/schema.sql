-- Yaaden — schéma Postgres (activé en production via api/_pg.js, qui
-- applique le même DDL de façon idempotente ; ce fichier est la référence).
-- Les identifiants sont en TEXT pour reprendre tels quels les ids actuels
-- du magasin Blob (migration idempotente, voir migrate-from-blob.js).
-- Application : psql "$DATABASE_URL" -f db/schema.sql

BEGIN;

CREATE TABLE IF NOT EXISTS accounts (
  id                TEXT PRIMARY KEY,
  phone             TEXT NOT NULL UNIQUE,          -- format +224XXXXXXXXX
  name              TEXT NOT NULL DEFAULT '',
  phone_verified_at TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS devices (
  device_id   TEXT PRIMARY KEY,
  secret_hash TEXT NOT NULL,                        -- SHA-256, jamais le secret
  account_id  TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  linked_at   TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_devices_account ON devices(account_id);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,                      -- SHA-256 du jeton
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  device_id  TEXT REFERENCES devices(device_id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_account ON sessions(account_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

-- Codes OTP en attente : empreinte seule, expiration, compteur d'essais.
CREATE TABLE IF NOT EXISTS otp_codes (
  phone_hash TEXT PRIMARY KEY,                      -- SHA-256 du téléphone
  code_hash  TEXT NOT NULL,                         -- SHA-256 du code
  attempts   INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);

-- Profil conducteur (vérification) : une ligne par appareil conducteur,
-- rattachée au compte quand il existe.
CREATE TABLE IF NOT EXISTS driver_profiles (
  driver_id          TEXT PRIMARY KEY,              -- device_id historique
  account_id         TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  driver_name        TEXT NOT NULL,
  driver_phone       TEXT NOT NULL,
  plate              TEXT NOT NULL,
  status             TEXT NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending','verified','rejected')),
  license_number     TEXT NOT NULL DEFAULT '',      -- jamais exposé publiquement
  license_expiry     DATE,
  registration_expiry DATE,
  insurance_expiry   DATE,
  submitted_at       TIMESTAMPTZ,
  decided_at         TIMESTAMPTZ,
  note               TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_driver_profiles_account ON driver_profiles(account_id);
CREATE INDEX IF NOT EXISTS idx_driver_profiles_status ON driver_profiles(status);

-- Approbation admin par document.
CREATE TABLE IF NOT EXISTS driver_documents (
  driver_id  TEXT NOT NULL REFERENCES driver_profiles(driver_id) ON DELETE CASCADE,
  document   TEXT NOT NULL CHECK (document IN ('identity','license','registration','insurance')),
  status     TEXT NOT NULL DEFAULT 'pending'
             CHECK (status IN ('missing','pending','approved','rejected')),
  expiry     DATE,
  decided_at TIMESTAMPTZ,
  PRIMARY KEY (driver_id, document)
);

CREATE TABLE IF NOT EXISTS vehicles (
  id            TEXT PRIMARY KEY,                   -- = driver_id (1 véhicule/conducteur au pilote)
  driver_id     TEXT NOT NULL REFERENCES driver_profiles(driver_id) ON DELETE CASCADE,
  brand         TEXT NOT NULL DEFAULT '',
  model         TEXT NOT NULL DEFAULT '',
  color         TEXT NOT NULL DEFAULT '',
  seats         INTEGER CHECK (seats IS NULL OR (seats >= 1 AND seats <= 12)),
  plate         TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_vehicles_driver ON vehicles(driver_id);

CREATE TABLE IF NOT EXISTS rides (
  id             TEXT PRIMARY KEY,
  driver_id      TEXT NOT NULL,
  account_id     TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  driver_name    TEXT NOT NULL,
  driver_phone   TEXT NOT NULL,
  plate          TEXT NOT NULL DEFAULT '',
  type           TEXT NOT NULL CHECK (type IN ('ville','inter')),
  from_place     TEXT NOT NULL,
  to_place       TEXT NOT NULL,
  ride_date      DATE NOT NULL,
  ride_time      TEXT NOT NULL,                     -- HH:MM
  price_gnf      INTEGER NOT NULL CHECK (price_gnf >= 1000 AND price_gnf <= 2000000),
  seats          INTEGER NOT NULL CHECK (seats >= 1 AND seats <= 8),
  seats_left     INTEGER NOT NULL CHECK (seats_left >= 0),
  options        TEXT[] NOT NULL DEFAULT '{}',
  meeting        TEXT NOT NULL DEFAULT '',
  description    TEXT NOT NULL DEFAULT '',
  car            TEXT NOT NULL DEFAULT '',
  status         TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','cancelled')),
  trip_status    TEXT NOT NULL DEFAULT 'idle'
                 CHECK (trip_status IN ('idle','arriving','arrived','in_progress','finished','completed')),
  trip_status_at TIMESTAMPTZ,
  version        INTEGER NOT NULL DEFAULT 1,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (from_place <> to_place),
  CHECK (seats_left <= seats)
);
CREATE INDEX IF NOT EXISTS idx_rides_search ON rides(type, from_place, to_place, ride_date)
  WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_rides_driver ON rides(driver_id, ride_date);
CREATE INDEX IF NOT EXISTS idx_rides_account ON rides(account_id);

CREATE TABLE IF NOT EXISTS bookings (
  id                 TEXT PRIMARY KEY,
  ride_id            TEXT NOT NULL REFERENCES rides(id) ON DELETE CASCADE,
  passenger_id       TEXT NOT NULL,                 -- device_id historique
  account_id         TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  passenger_name     TEXT NOT NULL,
  passenger_phone    TEXT NOT NULL,
  passenger_verified BOOLEAN NOT NULL DEFAULT FALSE,
  seats              INTEGER NOT NULL CHECK (seats >= 1 AND seats <= 8),
  status             TEXT NOT NULL DEFAULT 'confirmed'
                     CHECK (status IN ('confirmed','cancelled')),
  cancelled_reason   TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Anti-doublon garanti par la base : une seule réservation confirmée
-- par passager (appareil) et par trajet ; idem par compte quand il existe.
CREATE UNIQUE INDEX IF NOT EXISTS uq_bookings_passenger_ride
  ON bookings(passenger_id, ride_id) WHERE status = 'confirmed';
CREATE UNIQUE INDEX IF NOT EXISTS uq_bookings_account_ride
  ON bookings(account_id, ride_id)
  WHERE status = 'confirmed' AND account_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_bookings_ride ON bookings(ride_id, status);
CREATE INDEX IF NOT EXISTS idx_bookings_passenger ON bookings(passenger_id, status);
CREATE INDEX IF NOT EXISTS idx_bookings_account ON bookings(account_id, status);

CREATE TABLE IF NOT EXISTS reports (
  id                TEXT PRIMARY KEY,
  reporter_id       TEXT NOT NULL,
  account_id        TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  ride_id           TEXT REFERENCES rides(id) ON DELETE SET NULL,
  target_driver_key TEXT,
  target_name       TEXT NOT NULL DEFAULT '',
  target_phone      TEXT NOT NULL DEFAULT '',
  reason            TEXT NOT NULL,
  details           TEXT NOT NULL DEFAULT '',
  status            TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status, created_at DESC);

CREATE TABLE IF NOT EXISTS blocks (
  device_id         TEXT NOT NULL,
  blocked_driver_key TEXT NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (device_id, blocked_driver_key)
);

CREATE TABLE IF NOT EXISTS ratings (
  booking_id   TEXT PRIMARY KEY REFERENCES bookings(id) ON DELETE CASCADE,
  ride_id      TEXT NOT NULL REFERENCES rides(id) ON DELETE CASCADE,
  driver_id    TEXT NOT NULL,
  driver_key   TEXT NOT NULL,
  passenger_id TEXT NOT NULL,
  account_id   TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  first_name   TEXT NOT NULL DEFAULT 'Passager',
  stars        INTEGER NOT NULL CHECK (stars >= 1 AND stars <= 5),
  comment      TEXT NOT NULL DEFAULT '',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ratings_driver ON ratings(driver_id);
CREATE INDEX IF NOT EXISTS idx_ratings_driver_key ON ratings(driver_key);

CREATE TABLE IF NOT EXISTS audit_log (
  id         TEXT PRIMARY KEY,
  at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  action     TEXT NOT NULL,
  details    JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_log(at DESC);

-- ---------- Lot 4 : notifications, push, messagerie, paiement espèces ----------
CREATE TABLE IF NOT EXISTS notifications (
  id         TEXT PRIMARY KEY,
  device_id  TEXT NOT NULL,
  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  type       TEXT NOT NULL DEFAULT 'info',
  title      TEXT NOT NULL,
  body       TEXT NOT NULL DEFAULT '',
  url        TEXT NOT NULL DEFAULT '/',
  ride_id    TEXT REFERENCES rides(id) ON DELETE SET NULL,
  booking_id TEXT REFERENCES bookings(id) ON DELETE SET NULL,
  dedupe_key TEXT,
  read_at    TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  data       JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_notifications_device
  ON notifications(device_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_account
  ON notifications(account_id, created_at DESC);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id         TEXT PRIMARY KEY,              -- empreinte SHA-256 de l'endpoint
  device_id  TEXT NOT NULL,
  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  endpoint   TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  data       JSONB NOT NULL DEFAULT '{}'::jsonb  -- clés p256dh/auth du navigateur
);
CREATE INDEX IF NOT EXISTS idx_push_subs_device ON push_subscriptions(device_id);
CREATE INDEX IF NOT EXISTS idx_push_subs_account ON push_subscriptions(account_id);

CREATE TABLE IF NOT EXISTS messages (
  id          TEXT PRIMARY KEY,             -- <booking_id>/<message_id>
  booking_id  TEXT REFERENCES bookings(id) ON DELETE SET NULL,
  ride_id     TEXT REFERENCES rides(id) ON DELETE SET NULL,
  sender_role TEXT NOT NULL CHECK (sender_role IN ('driver','passenger','system')),
  sender_name TEXT NOT NULL DEFAULT '',
  text        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  data        JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_messages_booking ON messages(booking_id, created_at);

-- Paiement espèces déclaré (Yaaden n'encaisse pas) + signalement lié à un fil.
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'unpaid';
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS payment_method TEXT NOT NULL DEFAULT 'cash';
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS payment_amount_gnf INTEGER;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS payment_price_per_seat_gnf INTEGER;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS booking_id
  TEXT REFERENCES bookings(id) ON DELETE SET NULL;

COMMIT;

-- =====================================================================
-- Transaction de réservation garantissant la dernière place
-- (à utiliser côté API quand la base sera branchée ; le verrou de ligne
-- SELECT ... FOR UPDATE sérialise les réservations concurrentes sur le
-- même trajet, ce que le magasin Blob actuel ne peut pas garantir) :
--
-- BEGIN;
--   SELECT seats, seats_left, status, ride_date
--     FROM rides WHERE id = $1 FOR UPDATE;          -- verrou exclusif
--   -- vérifier en code : status='active', ride_date >= CURRENT_DATE,
--   -- seats_left >= $places demandées, sinon ROLLBACK + erreur métier.
--   INSERT INTO bookings (id, ride_id, passenger_id, account_id,
--     passenger_name, passenger_phone, passenger_verified, seats)
--     VALUES (...);                                  -- unicité anti-doublon
--   UPDATE rides SET seats_left = seats_left - $places,
--          version = version + 1 WHERE id = $1;
-- COMMIT;
--
-- Annulation idempotente :
-- BEGIN;
--   UPDATE bookings SET status='cancelled'
--     WHERE id = $1 AND status = 'confirmed';       -- 0 ligne = déjà annulée
--   -- si 1 ligne modifiée seulement :
--   UPDATE rides SET seats_left = LEAST(seats, seats_left + $places),
--          version = version + 1 WHERE id = $ride_id;
-- COMMIT;
-- =====================================================================

-- ---------- Lot 5 : admin, assurance, paramètres ----------
-- Comptes admin / sessions / blocages / paramètres vivent dans kv_store
-- (objets JSON admin-users/, admin-sessions/, bans/, settings/) : pas de
-- table dédiée nécessaire au pilote, le journal audit_log porte l'acteur.
ALTER TABLE driver_profiles ADD COLUMN IF NOT EXISTS insurance_company TEXT NOT NULL DEFAULT '';
ALTER TABLE driver_profiles ADD COLUMN IF NOT EXISTS insurance_policy_number TEXT NOT NULL DEFAULT '';
