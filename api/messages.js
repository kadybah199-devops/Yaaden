// Yaaden — Lot 4 : messagerie intégrée conducteur ↔ passager.
// Un fil par réservation confirmée : messages/<booking_id>/<id>.json,
// historique conservé (lecture possible même après annulation, envoi
// seulement si la réservation est confirmée et le trajet actif).
//
// GET  /api/messages?booking_id=<id>&device_id=<id> (jeton secret) :
//   fil complet pour le conducteur ou le passager de CETTE réservation.
//   Tout autre appareil : 403. Marque le fil comme lu pour le lecteur.
//   Lecture admin (x-admin-code) : uniquement si un signalement lié à
//   cette réservation existe — sinon 403, même avec le code admin.
// POST /api/messages {booking_id, device_id, text} : envoyer (max 1000
//   caractères, 10 messages/minute/appareil, blocage conducteur respecté
//   dans les deux sens). L'autre partie reçoit une notification.
// POST /api/messages?action=report {booking_id, device_id, reason,
//   details?} : signalement depuis le fil (ouvre la lecture admin du fil).
// Aucun numéro de téléphone n'est exposé par les messages (les messages
// système n'en contiennent jamais ; le WhatsApp reste un choix séparé).
import { send, handleOptions, requireToken, clean, newId,
  readBody, rejectOversized, validId, getJson, putJson, listJson,
  requireDevice, rateLimited, clientIp, accountIdForDevice,
  driverKey, blockedDriverKeys, resolveAdminActor } from './_lib.js';
import { notifyDevice, rideLabel } from './_notify.js';

const MAX_TEXT = 1000;

/* Charge réservation + trajet. Répond et renvoie null si introuvable. */
async function loadBookingRide(res, bookingId, t) {
  if (!/^[A-Za-z0-9-]+$/.test(bookingId || '')) {
    send(res, 400, { ok: false, error: 'Réservation invalide.' });
    return null;
  }
  const booking = await getJson('bookings/' + bookingId + '.json', t);
  if (!booking) {
    send(res, 404, { ok: false, error: 'Réservation introuvable.' });
    return null;
  }
  const ride = await getJson('rides/' + booking.ride_id + '.json', t);
  return { booking, ride };
}

/* Rôle d'un appareil sur cette réservation : 'driver' | 'passenger' | null.
   Le compte lié (OTP) permet d'agir depuis un autre téléphone. */
async function roleFor(booking, ride, deviceId, t) {
  if (!deviceId) return null;
  const accountId = await accountIdForDevice(deviceId, t);
  if (ride && (ride.driver_id === deviceId ||
      (accountId && ride.account_id && ride.account_id === accountId))) {
    return 'driver';
  }
  if (booking.passenger_id === deviceId ||
      (accountId && booking.account_id && booking.account_id === accountId)) {
    return 'passenger';
  }
  return null;
}

async function threadMessages(bookingId, t) {
  const all = await listJson('messages/' + bookingId + '/', t);
  return all
    .filter((m) => m && m.id && m.booking_id === bookingId)
    .sort((a, b) => String(a.created_at || '')
      .localeCompare(String(b.created_at || '')));
}

function publicMessage(m) {
  return {
    id: m.id,
    created_at: m.created_at,
    sender_role: m.sender_role,
    sender_name: m.sender_name || '',
    text: m.text,
  };
}

/* Marqueurs de lecture par rôle : messages-meta/<booking_id>.json. */
async function readMarkers(bookingId, t) {
  return (await getJson('messages-meta/' + bookingId + '.json', t)) ||
    { booking_id: bookingId, driver_read_at: null, passenger_read_at: null };
}

export default async function handler(req, res) {
  if (handleOptions(req, res)) return;
  if (rejectOversized(req, res)) return;
  const t = requireToken(res);
  if (!t) return;
  const q = req.query || {};
  const action = clean(q.action, 20);

  /* ---------- GET : lire le fil ---------- */
  if (req.method === 'GET') {
    const bookingId = typeof q.booking_id === 'string' ? q.booking_id : '';
    const loaded = await loadBookingRide(res, bookingId, t);
    if (!loaded) return;
    const { booking, ride } = loaded;

    const adminActor = await resolveAdminActor(req, t);
    if (adminActor && ['super_admin', 'moderator'].includes(adminActor.role)) {
      /* Admin : lecture seulement si un signalement lié existe. */
      const reports = await listJson('reports/', t);
      const linked = reports.some((r) => r && r.booking_id === bookingId);
      if (!linked) {
        return send(res, 403, {
          ok: false,
          error: 'Lecture admin du fil possible uniquement si un signalement lié à cette réservation existe.',
          code: 'admin_needs_report',
        });
      }
      const messages = await threadMessages(bookingId, t);
      return send(res, 200, {
        ok: true, role: 'admin',
        booking_id: bookingId,
        messages: messages.map(publicMessage),
      });
    }

    const deviceId = clean(q.device_id, 60);
    if (!validId(deviceId)) {
      return send(res, 400, { ok: false, error: 'Indiquez device_id.' });
    }
    if (!(await requireDevice(req, res, deviceId, t))) return;
    const role = await roleFor(booking, ride, deviceId, t);
    if (!role) {
      return send(res, 403, {
        ok: false,
        error: 'Seuls le conducteur et le passager de cette réservation peuvent lire ce fil.',
        code: 'not_a_participant',
      });
    }
    try {
      const messages = await threadMessages(bookingId, t);
      const markers = await readMarkers(bookingId, t);
      const myReadAt = role === 'driver'
        ? markers.driver_read_at : markers.passenger_read_at;
      const unread = messages.filter((m) =>
        m.sender_role !== role && m.sender_role !== 'system' &&
        (!myReadAt || m.created_at > myReadAt)).length;
      markers[role === 'driver' ? 'driver_read_at' : 'passenger_read_at'] =
        new Date().toISOString();
      await putJson('messages-meta/' + bookingId + '.json', markers, t)
        .catch(() => {});
      return send(res, 200, {
        ok: true,
        role,
        booking_id: bookingId,
        ride_id: booking.ride_id,
        booking_status: booking.status,
        can_send: booking.status === 'confirmed' &&
          !!ride && ride.status === 'active',
        unread_count: unread,
        messages: messages.map(publicMessage),
      });
    } catch (e) {
      console.error('messages: lecture impossible', e);
      return send(res, 500, { ok: false, error: 'Lecture impossible pour le moment.' });
    }
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST, OPTIONS');
    return send(res, 405, { ok: false, error: 'Méthode non autorisée.' });
  }

  const b = readBody(req);
  const bookingId = typeof b.booking_id === 'string' ? b.booking_id : '';
  const deviceId = clean(b.device_id, 60);
  if (!validId(deviceId)) {
    return send(res, 400, { ok: false, error: 'Appareil invalide.' });
  }
  const loaded = await loadBookingRide(res, bookingId, t);
  if (!loaded) return;
  const { booking, ride } = loaded;
  if (!(await requireDevice(req, res, deviceId, t))) return;
  const role = await roleFor(booking, ride, deviceId, t);
  if (!role) {
    return send(res, 403, {
      ok: false,
      error: 'Seuls le conducteur et le passager de cette réservation peuvent écrire dans ce fil.',
      code: 'not_a_participant',
    });
  }

  /* ---------- Signalement depuis le fil ---------- */
  if (action === 'report') {
    const reason = clean(b.reason, 120);
    const details = clean(b.details, 1000);
    if (!reason) {
      return send(res, 400, { ok: false, error: 'Motif de signalement requis.' });
    }
    if (rateLimited('report:' + deviceId, 10, 60 * 60 * 1000) ||
        rateLimited('report-ip:' + clientIp(req), 30, 60 * 60 * 1000)) {
      return send(res, 429, { ok: false, error: 'Trop de signalements. Réessayez plus tard.' });
    }
    try {
      const id = newId();
      const otherName = role === 'passenger'
        ? (ride ? ride.driver || '' : '') : (booking.passenger_name || '');
      await putJson('reports/' + id + '.json', {
        id,
        created_at: new Date().toISOString(),
        reporter_id: deviceId,
        account_id: await accountIdForDevice(deviceId, t),
        ride_id: booking.ride_id,
        booking_id: bookingId,
        target_driver_key: ride ? driverKey(ride.driver_id) : null,
        target_name: otherName,
        target_phone: '',
        reason,
        details,
        source: 'message_thread',
        status: 'open',
      }, t);
      return send(res, 200, { ok: true, id });
    } catch (e) {
      console.error('messages: signalement impossible', e);
      return send(res, 500, { ok: false, error: 'Signalement impossible pour le moment.' });
    }
  }

  /* ---------- Envoi d'un message ---------- */
  if (booking.status !== 'confirmed' || !ride || ride.status !== 'active') {
    return send(res, 409, {
      ok: false,
      error: 'Ce fil est en lecture seule : la réservation ou le trajet est annulé.',
      code: 'thread_read_only',
    });
  }
  const rawText = typeof b.text === 'string' ? b.text : '';
  if (rawText.length > MAX_TEXT) {
    return send(res, 400, {
      ok: false,
      error: 'Message trop long (' + MAX_TEXT + ' caractères maximum).',
      code: 'message_too_long',
    });
  }
  const text = clean(rawText, MAX_TEXT);
  if (!text) {
    return send(res, 400, { ok: false, error: 'Message vide.' });
  }
  /* Blocage existant respecté dans les deux sens : si le passager a
     bloqué ce conducteur, plus aucun message ne passe dans le fil. */
  const blocked = await blockedDriverKeys(booking.passenger_id, t);
  if (blocked.includes(driverKey(ride.driver_id))) {
    return send(res, 403, {
      ok: false,
      error: 'Messagerie fermée : ce conducteur est bloqué par le passager.',
      code: 'driver_blocked',
    });
  }
  if (rateLimited('msg:' + deviceId, 10, 60 * 1000) ||
      rateLimited('msg-ip:' + clientIp(req), 60, 60 * 1000)) {
    return send(res, 429, {
      ok: false,
      error: 'Trop de messages. Attendez une minute avant de réécrire.',
      code: 'message_rate_limited',
    });
  }
  try {
    const id = newId();
    const senderName = role === 'driver'
      ? (ride.driver || 'Conducteur') : (booking.passenger_name || 'Passager');
    const msg = {
      id,
      booking_id: bookingId,
      ride_id: booking.ride_id,
      created_at: new Date().toISOString(),
      sender_role: role,
      sender_name: clean(senderName, 80),
      sender_device_id: deviceId,
      text,
    };
    await putJson('messages/' + bookingId + '/' + id + '.json', msg, t);
    /* Notification à l'autre partie (aperçu sans téléphone). */
    const recipient = role === 'driver' ? booking.passenger_id : ride.driver_id;
    await notifyDevice(recipient, {
      type: 'new_message',
      title: 'Nouveau message — ' + senderName,
      body: text.slice(0, 140),
      url: '/',
      ride_id: booking.ride_id,
      booking_id: bookingId,
    }, t);
    return send(res, 200, { ok: true, message: publicMessage(msg) });
  } catch (e) {
    console.error('messages: envoi impossible', e);
    return send(res, 500, { ok: false, error: 'Envoi impossible pour le moment.' });
  }
}
