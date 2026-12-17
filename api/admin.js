// Yaaden — administration complète (Lot 5).
// Authentification : comptes admin séparés (POST ?action=login
// {username, password} → jeton de session 12 h, en-tête
// x-admin-session) avec rôles super_admin / moderator / support
// (lecture seule, données masquées). Le code admin historique
// (x-admin-code) reste un secours super-admin documenté, destiné à
// créer le premier compte puis à ne plus servir au quotidien.
// GET  ?view=me|stats|users|drivers|rides|bookings|reports|insurance|
//      audit|settings|admins|export|backup
// POST ?action=login|logout|create-admin|update-admin|
//      report-update|ban|unban|settings|insurance-verify
// Aucune donnée sensible au-delà du rôle : le support voit des
// téléphones masqués et ni permis ni numéro de police d'assurance.
import { send, handleOptions, requireToken, clean, newId, readBody,
  rejectOversized, validId, getJson, putJson, delBlob, listJson,
  rateLimited, clientIp, logAdmin, documentExpiryInfo, driverKey,
  ADMIN_ROLES, ADMIN_SESSION_MS, hashPassword, passwordOk, hashSecret,
  newSecret, requireAdminRole, resolveAdminActor, maskPhone,
  platformSettings, DEFAULT_SETTINGS, insuranceStatus, todayISO }
  from './_lib.js';

const READ = ['super_admin', 'moderator', 'support'];
const WRITE = ['super_admin', 'moderator'];
const SUPER = ['super_admin'];
const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,39}$/;

function publicAdmin(u) {
  return { id: u.id, username: u.username, role: u.role,
    active: u.active !== false, created_at: u.created_at || null,
    last_login_at: u.last_login_at || null };
}

function csvEscape(v) {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function toCsv(rows) {
  return rows.map((r) => r.map(csvEscape).join(';')).join('\n') + '\n';
}

async function loadAll(t) {
  const [accounts, devices, verifs, rides, bookings, reports, ratings,
    audit, bans] = await Promise.all([
    listJson('accounts/', t).catch(() => []),
    listJson('devices/', t).catch(() => []),
    listJson('verifications/', t),
    listJson('rides/', t),
    listJson('bookings/', t),
    listJson('reports/', t),
    listJson('ratings/', t).catch(() => []),
    listJson('audit/', t).catch(() => []),
    listJson('bans/', t).catch(() => []),
  ]);
  return { accounts: accounts.filter((a) => a && a.id && a.phone),
    devices, verifs, rides, bookings, reports, ratings, audit, bans };
}

function stats(data) {
  const today = todayISO();
  const rides = data.rides;
  const bookings = data.bookings;
  const cancelledBookings = bookings.filter((b) => b.status === 'cancelled').length;
  const finished = rides.filter((r) => ['finished', 'completed'].includes(r.trip_status)).length;
  const expiring = [];
  for (const v of data.verifs) {
    const info = documentExpiryInfo(v);
    for (const s of info.expiring_soon) {
      expiring.push({ driver_id: v.driver_id, driver_name: v.driver_name,
        document: s.document, expiry: s.expiry, days: s.days });
    }
    for (const d of info.expired) {
      expiring.push({ driver_id: v.driver_id, driver_name: v.driver_name,
        document: d, expiry: v[d + '_expiry'] || null, days: -1 });
    }
  }
  const corridors = {};
  for (const r of rides) {
    const k = r.from + ' → ' + r.to;
    corridors[k] = (corridors[k] || 0) + 1;
  }
  return {
    generated_at: new Date().toISOString(),
    accounts: data.accounts.length,
    devices: data.devices.length,
    drivers_total: data.verifs.length,
    drivers_verified: data.verifs.filter((v) => v.status === 'verified').length,
    drivers_pending: data.verifs.filter((v) => v.status === 'pending').length,
    rides_total: rides.length,
    rides_active_upcoming: rides.filter((r) => r.status === 'active' && r.date >= today).length,
    rides_finished: finished,
    rides_cancelled: rides.filter((r) => r.status === 'cancelled').length,
    bookings_total: bookings.length,
    bookings_confirmed: bookings.filter((b) => b.status === 'confirmed').length,
    bookings_cancelled: cancelledBookings,
    booking_cancellation_rate: bookings.length
      ? Math.round((cancelledBookings / bookings.length) * 1000) / 10 : null,
    reports_open: data.reports.filter((r) => (r.status || 'open') === 'open').length,
    reports_total: data.reports.length,
    ratings_count: data.ratings.length,
    bans_active: data.bans.filter((b) => b.active).length,
    documents_expiring_or_expired: expiring,
    corridors,
    insurance: {
      verified_document: data.verifs.filter((v) => insuranceStatus(v) === 'verified_document').length,
      declared: data.verifs.filter((v) => insuranceStatus(v) === 'declared').length,
      expired: data.verifs.filter((v) => insuranceStatus(v) === 'expired').length,
      missing: data.verifs.filter((v) => insuranceStatus(v) === 'missing').length,
    },
    note: 'Statistiques calculées depuis les données réelles de la plateforme ; aucun chiffre estimé.',
  };
}

export default async function handler(req, res) {
  if (handleOptions(req, res)) return;
  if (rejectOversized(req, res)) return;
  const t = requireToken(res);
  if (!t) return;
  const q = req.query || {};
  const action = clean(q.action, 30);
  const view = clean(q.view, 30);

  /* ---------- Connexion / déconnexion ---------- */
  if (req.method === 'POST' && action === 'login') {
    const b = readBody(req);
    const username = clean(b.username, 40).toLowerCase();
    const password = typeof b.password === 'string' ? b.password : '';
    if (rateLimited('admin-login:' + clientIp(req), 10, 10 * 60 * 1000) ||
        rateLimited('admin-login-user:' + username, 10, 10 * 60 * 1000)) {
      return send(res, 429, { ok: false, error: 'Trop de tentatives. Réessayez dans quelques minutes.' });
    }
    const users = await listJson('admin-users/', t).catch(() => []);
    const user = users.find((u) => u.username === username);
    if (!user || user.active === false || !passwordOk(password, user.password)) {
      await logAdmin('admin_login_failed', { username }, t, null);
      return send(res, 401, { ok: false, error: 'Identifiant ou mot de passe incorrect.' });
    }
    const token = newSecret();
    const expires = new Date(Date.now() + ADMIN_SESSION_MS).toISOString();
    await putJson('admin-sessions/' + hashSecret(token) + '.json', {
      admin_id: user.id, created_at: new Date().toISOString(), expires_at: expires,
    }, t);
    user.last_login_at = new Date().toISOString();
    await putJson('admin-users/' + user.id + '.json', user, t).catch(() => {});
    await logAdmin('admin_login', {}, t,
      { id: user.id, username: user.username, role: user.role, via: 'session' });
    return send(res, 200, { ok: true, token, expires_at: expires,
      admin: publicAdmin(user) });
  }
  if (req.method === 'POST' && action === 'logout') {
    const tok = req.headers['x-admin-session'];
    const actor = await resolveAdminActor(req, t);
    if (typeof tok === 'string' && tok.length >= 32) {
      await delBlob('admin-sessions/' + hashSecret(tok) + '.json', t).catch(() => {});
    }
    if (actor) await logAdmin('admin_logout', {}, t, actor);
    return send(res, 200, { ok: true });
  }

  /* ---------- Lectures ---------- */
  if (req.method === 'GET') {
    if (view === 'export' || view === 'backup' || view === 'admins') {
      const actor = await requireAdminRole(req, res, t, SUPER);
      if (!actor) return;
      if (view === 'admins') {
        const users = await listJson('admin-users/', t).catch(() => []);
        return send(res, 200, { ok: true, admins: users.map(publicAdmin), actor });
      }
      const data = await loadAll(t);
      await logAdmin(view === 'export' ? 'admin_export_csv' : 'admin_backup_export',
        { kind: clean(q.kind, 20) || 'all' }, t, actor);
      if (view === 'backup') {
        return send(res, 200, { ok: true, backup: {
          exported_at: new Date().toISOString(), version: '7.9',
          verifications: data.verifs, rides: data.rides,
          bookings: data.bookings, reports: data.reports,
          ratings: data.ratings, audit: data.audit, bans: data.bans,
          settings: await platformSettings(t),
        } });
      }
      const kind = clean(q.kind, 20) || 'rides';
      let rows;
      if (kind === 'bookings') {
        rows = [['id', 'ride_id', 'passager', 'telephone', 'places', 'statut',
          'paiement', 'creee_le']].concat(data.bookings.map((b) => [
          b.id, b.ride_id, b.passenger_name, b.passenger_phone, b.seats,
          b.status, (b.payment && b.payment.status) || 'unpaid', b.created_at]));
      } else if (kind === 'drivers') {
        rows = [['driver_id', 'nom', 'telephone', 'plaque', 'statut',
          'assurance_statut', 'assurance_expiration', 'soumis_le']]
          .concat(data.verifs.map((v) => [v.driver_id, v.driver_name,
            v.driver_phone, v.plate, v.status, insuranceStatus(v),
            v.insurance_expiry || '', v.submitted_at]));
      } else if (kind === 'reports') {
        rows = [['id', 'motif', 'statut', 'personne_signalee', 'trajet',
          'cree_le']].concat(data.reports.map((r) => [r.id, r.reason,
          r.status || 'open', r.target_name || '', r.ride_id || '', r.created_at]));
      } else {
        rows = [['id', 'depart', 'arrivee', 'date', 'heure', 'conducteur',
          'plaque', 'prix_gnf', 'places', 'places_restantes', 'statut',
          'etat_trajet']].concat(data.rides.map((r) => [r.id, r.from, r.to,
          r.date, r.time, r.driver, r.plate || '', r.price, r.seats,
          r.seats_left, r.status, r.trip_status || 'idle']));
      }
      return send(res, 200, { ok: true, kind, filename: 'yaaden-' + kind + '.csv',
        csv: toCsv(rows) });
    }

    const actor = await requireAdminRole(req, res, t, READ);
    if (!actor) return;
    const support = actor.role === 'support';
    const phone = (p) => (support ? maskPhone(p) : (p || ''));
    if (view === 'me' || !view) {
      return send(res, 200, { ok: true, actor,
        settings: await platformSettings(t) });
    }
    const data = await loadAll(t);
    if (view === 'stats') return send(res, 200, { ok: true, stats: stats(data), actor });
    if (view === 'settings') {
      return send(res, 200, { ok: true, settings: await platformSettings(t),
        defaults: DEFAULT_SETTINGS, actor });
    }
    if (view === 'users') {
      const bans = {};
      data.bans.forEach((b) => { bans[b.device_id] = b; });
      const users = data.accounts.map((a) => ({
        id: a.id, name: a.name || '', phone: phone(a.phone),
        phone_verified_at: a.phone_verified_at || null,
        created_at: a.created_at || null,
      }));
      const devices = data.devices.map((d) => ({
        device_id: d.device_id, account_id: d.account_id || null,
        created_at: d.created_at || null,
        banned: !!(bans[d.device_id] && bans[d.device_id].active),
        ban_reason: bans[d.device_id] && bans[d.device_id].active
          ? (support ? '' : bans[d.device_id].reason || '') : '',
      }));
      return send(res, 200, { ok: true, users, devices, actor });
    }
    if (view === 'drivers' || view === 'insurance') {
      const items = data.verifs.map((v) => ({
        driver_id: v.driver_id, driver_name: v.driver_name,
        driver_phone: phone(v.driver_phone), plate: v.plate || '',
        status: v.status, submitted_at: v.submitted_at,
        decided_at: v.decided_at || null,
        vehicle: [v.vehicle_brand, v.vehicle_model, v.vehicle_color]
          .filter(Boolean).join(' '),
        vehicle_seats: v.vehicle_seats || null,
        license_expiry: v.license_expiry || '',
        registration_expiry: v.registration_expiry || '',
        documents: v.documents || null,
        documents_expired: documentExpiryInfo(v).expired,
        documents_expiring_soon: documentExpiryInfo(v).expiring_soon,
        insurance: {
          status: insuranceStatus(v),
          company: v.insurance_company || '',
          policy_number: support ? '' : (v.insurance_policy_number || ''),
          expiry: v.insurance_expiry || '',
          document_status: (v.documents && v.documents.insurance &&
            v.documents.insurance.status) || 'missing',
        },
      }));
      return send(res, 200, { ok: true, drivers: items, actor,
        insurance_note: 'Yaaden enregistre et contrôle les documents déclarés ; ' +
          'Yaaden ne fournit aucune assurance et ne promet aucune couverture. ' +
          'En cas de sinistre, c’est l’assurance du conducteur qui s’applique.' });
    }
    if (view === 'rides') {
      return send(res, 200, { ok: true, actor, rides: data.rides.map((r) => ({
        id: r.id, from: r.from, to: r.to, date: r.date, time: r.time,
        driver: r.driver, driver_id: support ? '' : r.driver_id,
        phone: phone(r.phone), plate: r.plate || '', price: r.price,
        seats: r.seats, seats_left: r.seats_left, status: r.status,
        trip_status: r.trip_status || 'idle', type: r.type,
        created_at: r.created_at,
      })) });
    }
    if (view === 'bookings') {
      return send(res, 200, { ok: true, actor, bookings: data.bookings.map((b) => ({
        id: b.id, ride_id: b.ride_id, passenger_name: b.passenger_name,
        passenger_phone: phone(b.passenger_phone),
        passenger_id: support ? '' : b.passenger_id,
        seats: b.seats, status: b.status,
        payment_status: (b.payment && b.payment.status) || 'unpaid',
        payment_amount_gnf: (b.payment && b.payment.amount_gnf) ?? null,
        created_at: b.created_at,
      })) });
    }
    if (view === 'reports') {
      return send(res, 200, { ok: true, actor, reports: data.reports.map((r) => ({
        id: r.id, created_at: r.created_at, reason: r.reason,
        details: r.details || '', status: r.status || 'open',
        admin_notes: r.admin_notes || [],
        target_name: r.target_name || '',
        target_phone: phone(r.target_phone),
        ride_id: r.ride_id || null, booking_id: r.booking_id || null,
        reporter_id: support ? '' : r.reporter_id,
      })) });
    }
    if (view === 'audit') {
      const items = data.audit
        .sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')))
        .slice(0, 300)
        .map((a) => ({ id: a.id, at: a.at, action: a.action,
          actor: a.actor || null,
          details: support ? {} : (a.details || {}),
          before: support ? null : (a.before ?? null),
          after: support ? null : (a.after ?? null) }));
      return send(res, 200, { ok: true, audit: items, actor });
    }
    return send(res, 400, { ok: false, error: 'Vue inconnue.' });
  }

  /* ---------- Écritures ---------- */
  if (req.method === 'POST') {
    const b = readBody(req);

    if (action === 'create-admin' || action === 'update-admin') {
      const actor = await requireAdminRole(req, res, t, SUPER);
      if (!actor) return;
      if (action === 'create-admin') {
        const username = clean(b.username, 40).toLowerCase();
        const password = typeof b.password === 'string' ? b.password : '';
        const role = clean(b.role, 20);
        if (!USERNAME_RE.test(username) || password.length < 10 ||
            !ADMIN_ROLES.includes(role)) {
          return send(res, 400, { ok: false,
            error: 'Identifiant (lettres/chiffres), mot de passe de 10 caractères minimum et rôle valides requis.' });
        }
        const users = await listJson('admin-users/', t).catch(() => []);
        if (users.some((u) => u.username === username)) {
          return send(res, 409, { ok: false, error: 'Cet identifiant admin existe déjà.' });
        }
        const user = { id: 'adm-' + newId(), username, role, active: true,
          password: hashPassword(password),
          created_at: new Date().toISOString(), last_login_at: null };
        await putJson('admin-users/' + user.id + '.json', user, t);
        await logAdmin('admin_user_created', { username, role }, t, actor,
          null, { username, role, active: true });
        return send(res, 200, { ok: true, admin: publicAdmin(user) });
      }
      const id = clean(b.id, 60);
      const user = validId(id) ? await getJson('admin-users/' + id + '.json', t) : null;
      if (!user) return send(res, 404, { ok: false, error: 'Compte admin introuvable.' });
      const before = publicAdmin(user);
      if (b.role !== undefined) {
        if (!ADMIN_ROLES.includes(b.role)) {
          return send(res, 400, { ok: false, error: 'Rôle invalide.' });
        }
        user.role = b.role;
      }
      if (b.active !== undefined) user.active = !!b.active;
      if (typeof b.password === 'string' && b.password) {
        if (b.password.length < 10) {
          return send(res, 400, { ok: false, error: 'Mot de passe de 10 caractères minimum.' });
        }
        user.password = hashPassword(b.password);
      }
      /* Garde-fou : ne pas se verrouiller dehors. */
      if (actor.id === user.id && (user.active === false || user.role !== 'super_admin')) {
        return send(res, 400, { ok: false,
          error: 'Vous ne pouvez pas désactiver ou rétrograder votre propre compte super-admin.' });
      }
      await putJson('admin-users/' + user.id + '.json', user, t);
      await logAdmin('admin_user_updated', { username: user.username }, t, actor,
        before, publicAdmin(user));
      return send(res, 200, { ok: true, admin: publicAdmin(user) });
    }

    const actor = await requireAdminRole(req, res, t, WRITE);
    if (!actor) return;

    if (action === 'report-update') {
      const id = clean(b.id, 60);
      const status = clean(b.status, 20);
      const note = clean(b.note, 1000);
      if (!/^[A-Za-z0-9-]+$/.test(id) ||
          (status && !['open', 'in_progress', 'closed'].includes(status))) {
        return send(res, 400, { ok: false, error: 'Paramètres de signalement invalides.' });
      }
      const report = await getJson('reports/' + id + '.json', t);
      if (!report) return send(res, 404, { ok: false, error: 'Signalement introuvable.' });
      const before = { status: report.status || 'open' };
      if (status) report.status = status;
      if (note) {
        report.admin_notes = (report.admin_notes || []).concat([{
          at: new Date().toISOString(), by: actor.username, note }]);
      }
      report.updated_at = new Date().toISOString();
      await putJson('reports/' + id + '.json', report, t);
      await logAdmin('report_updated', { report_id: id }, t, actor, before,
        { status: report.status, note_added: !!note });
      return send(res, 200, { ok: true, status: report.status });
    }

    if (action === 'ban' || action === 'unban') {
      const deviceId = clean(b.device_id, 60);
      const reason = clean(b.reason, 500);
      if (!validId(deviceId) || (action === 'ban' && !reason)) {
        return send(res, 400, { ok: false,
          error: 'Appareil valide et motif de blocage requis.' });
      }
      const existing = await getJson('bans/' + deviceId + '.json', t);
      const before = existing ? { active: !!existing.active } : null;
      const ban = { device_id: deviceId, active: action === 'ban',
        reason: action === 'ban' ? reason : (existing && existing.reason) || '',
        by: actor.username, at: new Date().toISOString(),
        history: ((existing && existing.history) || []).concat([{
          at: new Date().toISOString(), action, by: actor.username,
          reason: reason || '' }]) };
      await putJson('bans/' + deviceId + '.json', ban, t);
      await logAdmin(action === 'ban' ? 'device_banned' : 'device_unbanned',
        { device_id: deviceId, reason }, t, actor, before,
        { active: ban.active });
      return send(res, 200, { ok: true, banned: ban.active });
    }

    if (action === 'insurance-verify') {
      const driverId = clean(b.driver_id, 60);
      const decision = clean(b.decision, 20);
      if (!validId(driverId) || !['approved', 'rejected'].includes(decision)) {
        return send(res, 400, { ok: false, error: 'Paramètres assurance invalides.' });
      }
      const v = await getJson('verifications/' + driverId + '.json', t);
      if (!v) return send(res, 404, { ok: false, error: 'Conducteur introuvable.' });
      if (!v.documents) v.documents = {};
      const before = { insurance_status: insuranceStatus(v) };
      v.documents.insurance = Object.assign({}, v.documents.insurance, {
        status: decision, decided_at: new Date().toISOString(),
        expiry: v.insurance_expiry || null });
      await putJson('verifications/' + driverId + '.json', v, t);
      await logAdmin('insurance_document_decided',
        { driver_id: driverId, decision }, t, actor, before,
        { insurance_status: insuranceStatus(v) });
      return send(res, 200, { ok: true, insurance_status: insuranceStatus(v),
        note: 'Contrôle documentaire uniquement : aucune couverture promise par Yaaden.' });
    }

    if (action === 'settings') {
      if (actor.role !== 'super_admin') {
        return send(res, 403, { ok: false,
          error: 'Seul un super-admin modifie les paramètres de la plateforme.',
          code: 'admin_role_forbidden' });
      }
      const current = await platformSettings(t);
      const next = { ...current };
      if (Array.isArray(b.corridors)) {
        next.corridors = b.corridors
          .map((c) => clean(c, 80)).filter(Boolean).slice(0, 20);
      }
      if (b.max_active_bookings !== undefined) {
        const n = Number(b.max_active_bookings);
        if (!Number.isInteger(n) || n < 1 || n > 20) {
          return send(res, 400, { ok: false,
            error: 'Limite de réservations actives : entier de 1 à 20.' });
        }
        next.max_active_bookings = n;
      }
      await putJson('settings/platform.json', next, t);
      await logAdmin('platform_settings_updated', {}, t, actor, current, next);
      return send(res, 200, { ok: true, settings: next });
    }

    return send(res, 400, { ok: false, error: 'Action inconnue.' });
  }

  res.setHeader('Allow', 'GET, POST, OPTIONS');
  return send(res, 405, { ok: false, error: 'Méthode non autorisée.' });
}
