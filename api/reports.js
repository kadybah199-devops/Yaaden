// Yaaden — signalement et blocage (Lot 2).
// POST /api/reports {reporter_id, ride_id?|target_phone?|target_name?,
//   reason, details?} : signalement stocké, lecture admin uniquement.
// GET /api/reports (code admin) : tous les signalements, récents d'abord.
// POST /api/reports?action=block {device_id, blocked_driver_key} :
//   bloque un conducteur (clé publique non réversible, voir driverKey).
// POST /api/reports?action=unblock {device_id, blocked_driver_key}
// GET /api/reports?device_id=<id> (jeton secret) : blocages de l'appareil.
// Les trajets des conducteurs bloqués sont masqués côté API (liste des
// trajets) et côté client.
import { send, handleOptions, requireToken, requireAdminRole, clean, newId,
  readBody, rejectOversized, validId, validPhone,
  getJson, putJson, listJson, requireDevice, rateLimited, clientIp,
  driverKey, blockedDriverKeys, accountIdForDevice, maskPhone } from './_lib.js';

const KEY_RE = /^[a-f0-9]{16,64}$/;

export default async function handler(req, res) {
  if (handleOptions(req, res)) return;
  if (rejectOversized(req, res)) return;
  const t = requireToken(res);
  if (!t) return;
  const q = req.query || {};
  const action = clean(q.action, 20);

  if (req.method === 'GET') {
    const deviceId = clean(q.device_id, 60);
    if (deviceId) {
      if (!validId(deviceId)) return send(res, 400, { ok: false, error: 'Identifiant invalide.' });
      if (!(await requireDevice(req, res, deviceId, t))) return;
      return send(res, 200, { ok: true, blocked: await blockedDriverKeys(deviceId, t) });
    }
    const actor = await requireAdminRole(req, res, t,
      ['super_admin', 'moderator', 'support']);
    if (!actor) return;
    try {
      const support = actor.role === 'support';
      const all = await listJson('reports/', t);
      const items = all.map((r) => ({
        id: r.id,
        created_at: r.created_at,
        reporter_id: support ? '' : r.reporter_id,
        ride_id: r.ride_id || null,
        booking_id: r.booking_id || null,
        target_driver_key: r.target_driver_key || null,
        target_name: r.target_name || '',
        target_phone: support ? maskPhone(r.target_phone) : (r.target_phone || ''),
        reason: r.reason,
        details: r.details || '',
        status: r.status || 'open',
        admin_notes: r.admin_notes || [],
      }));
      return send(res, 200, { ok: true, reports: items });
    } catch (e) {
      console.error('reports: lecture impossible', e);
      return send(res, 500, { ok: false, error: 'Lecture impossible pour le moment.' });
    }
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST, OPTIONS');
    return send(res, 405, { ok: false, error: 'Méthode non autorisée.' });
  }

  const b = readBody(req);

  /* ---------- Blocage / déblocage ---------- */
  if (action === 'block' || action === 'unblock') {
    const deviceId = clean(b.device_id, 60);
    const key = clean(b.blocked_driver_key, 64).toLowerCase();
    if (!validId(deviceId) || !KEY_RE.test(key)) {
      return send(res, 400, { ok: false, error: 'Paramètres de blocage invalides.' });
    }
    if (!(await requireDevice(req, res, deviceId, t))) return;
    if (rateLimited('block:' + deviceId, 60, 60 * 60 * 1000)) {
      return send(res, 429, { ok: false, error: 'Trop de demandes. Réessayez plus tard.' });
    }
    try {
      const current = await blockedDriverKeys(deviceId, t);
      const next = action === 'block'
        ? Array.from(new Set(current.concat([key]))).slice(0, 200)
        : current.filter((k) => k !== key);
      await putJson('blocks/' + deviceId + '.json', {
        device_id: deviceId,
        blocked: next,
        updated_at: new Date().toISOString(),
      }, t);
      return send(res, 200, { ok: true, blocked: next });
    } catch (e) {
      console.error('reports: blocage impossible', e);
      return send(res, 500, { ok: false, error: 'Blocage impossible pour le moment.' });
    }
  }

  /* ---------- Signalement ---------- */
  const reporterId = clean(b.reporter_id, 60);
  const rideId = typeof b.ride_id === 'string' ? b.ride_id : '';
  const bookingId = typeof b.booking_id === 'string' ? b.booking_id : '';
  const targetName = clean(b.target_name, 80);
  const targetPhone = clean(b.target_phone, 30);
  const reason = clean(b.reason, 120);
  const details = clean(b.details, 1000);
  if (!validId(reporterId) || !reason) {
    return send(res, 400, { ok: false, error: 'Motif de signalement requis.' });
  }
  if (rideId && !/^[A-Za-z0-9-]+$/.test(rideId)) {
    return send(res, 400, { ok: false, error: 'Trajet invalide.' });
  }
  if (bookingId && !/^[A-Za-z0-9-]+$/.test(bookingId)) {
    return send(res, 400, { ok: false, error: 'Réservation invalide.' });
  }
  if (targetPhone && !validPhone(targetPhone)) {
    return send(res, 400, { ok: false, error: 'Téléphone signalé invalide.' });
  }
  if (!rideId && !targetPhone && !targetName) {
    return send(res, 400, { ok: false, error: 'Indiquez le trajet ou la personne signalée.' });
  }
  if (!(await requireDevice(req, res, reporterId, t))) return;
  if (rateLimited('report:' + reporterId, 10, 60 * 60 * 1000) ||
      rateLimited('report-ip:' + clientIp(req), 30, 60 * 60 * 1000)) {
    return send(res, 429, { ok: false, error: 'Trop de signalements. Réessayez plus tard.' });
  }
  try {
    let targetDriverKey = null;
    let resolvedName = targetName;
    if (rideId) {
      const ride = await getJson('rides/' + rideId + '.json', t);
      if (!ride) return send(res, 404, { ok: false, error: 'Trajet introuvable.' });
      targetDriverKey = driverKey(ride.driver_id);
      if (!resolvedName) resolvedName = ride.driver || '';
    }
    const id = newId();
    const report = {
      id,
      created_at: new Date().toISOString(),
      reporter_id: reporterId,
      account_id: await accountIdForDevice(reporterId, t),
      ride_id: rideId || null,
      booking_id: bookingId || null,
      target_driver_key: targetDriverKey,
      target_name: resolvedName,
      target_phone: targetPhone,
      reason,
      details,
      status: 'open',
    };
    await putJson('reports/' + id + '.json', report, t);
    return send(res, 200, { ok: true, id });
  } catch (e) {
    console.error('reports: signalement impossible', e);
    return send(res, 500, { ok: false, error: 'Signalement impossible pour le moment.' });
  }
}
