// Yaaden — signal d'arrivée + géolocalisation / sécurité des trajets (Lot 3).
// POST /api/trip-status {ride_id, driver_id, status: idle|arriving|arrived} :
//   signal d'arrivée du conducteur (comportement historique conservé).
// POST /api/trip-status {action, ...} (action aussi acceptée en ?action=) :
//   share_location {ride_id, driver_id, lat, lng, accuracy}
//   stop_sharing   {ride_id, driver_id}
//   confirm_presence {ride_id, device_id}      (conducteur ou passager confirmé)
//   start          {ride_id, driver_id, code}  (code de rendez-vous passager)
//   finish         {ride_id, driver_id}
//   create_share   {ride_id, device_id}        (lien proche, 3 h)
//   revoke_share   {share_token, device_id}
// GET /api/trip-status?ride_id=<id> : statut + point de rendez-vous publics ;
//   la position du conducteur n'est ajoutée que pour le conducteur, un
//   passager confirmé ou l'admin — jamais pour le public ni un non-réservant.
// GET /api/trip-status?share=<jeton> : suivi proche (aucun téléphone,
//   aucun identifiant), jeton révocable expirant après 3 h.
import { send, handleOptions, requireToken, clean, readBody,
  rejectOversized, getJson, putJson, listJson, requireDevice,
  deviceHeaders, deviceSecretOk, accountIdForDevice, rateLimited,
  hashSecret, newSecret, newMeetingCode, validGuineaCoords,
  meetingCoords, destCoords, freshLocation, tripAlerts,
  haversineKm, clearRideLocation, finiteNumber, resolveAdminActor } from './_lib.js';
import { notifyDevice, rideLabel } from './_notify.js';

const STATUSES = ['idle', 'arriving', 'arrived'];
const SHARE_TTL_MS = 3 * 60 * 60 * 1000;
const SHARE_AFTER_FINISH_MS = 30 * 60 * 1000;

async function confirmedBookings(rideId, t) {
  const all = await listJson('bookings/', t);
  return all.filter((b) => b.ride_id === rideId && b.status === 'confirmed');
}

/* Rôle d'un appareil authentifié sur ce trajet :
   { role: 'driver'|'passenger'|null, booking, accountId }.
   Le conducteur peut agir depuis un autre appareil lié à son compte,
   idem pour le passager. */
async function roleFor(ride, deviceId, t, bookings) {
  if (!deviceId) return { role: null, booking: null, accountId: null };
  const accountId = await accountIdForDevice(deviceId, t);
  if (ride.driver_id === deviceId ||
      (accountId && ride.account_id && ride.account_id === accountId)) {
    return { role: 'driver', booking: null, accountId };
  }
  const list = bookings || await confirmedBookings(ride.id, t);
  const booking = list.find((b) => b.passenger_id === deviceId ||
    (accountId && b.account_id && b.account_id === accountId)) || null;
  return { role: booking ? 'passenger' : null, booking, accountId };
}

/* Charge le trajet + authentifie l'appareil indiqué (jeton secret).
   Répond et renvoie null en cas d'échec. */
async function loadRideAndAuth(req, res, rideId, deviceId, t) {
  if (!/^[A-Za-z0-9-]+$/.test(rideId) || !deviceId) {
    send(res, 400, { ok: false, error: 'Champs obligatoires manquants ou invalides.' });
    return null;
  }
  const ride = await getJson('rides/' + rideId + '.json', t);
  if (!ride) {
    send(res, 404, { ok: false, error: 'Trajet introuvable.' });
    return null;
  }
  if (!(await requireDevice(req, res, deviceId, t))) return null;
  return ride;
}

async function saveRide(res, ride, t) {
  try {
    await putJson('rides/' + ride.id + '.json', ride, t);
    return true;
  } catch (e) {
    console.error('trip-status: mise à jour impossible', e);
    send(res, 500, { ok: false, error: 'Mise à jour impossible pour le moment.' });
    return false;
  }
}

/* Champs position pour les seuls ayants droit (conducteur, passager
   confirmé, admin, lien de partage valide). Position périmée (> 10 min)
   ou partage arrêté : location null + location_stale, avec l'heure de
   la dernière position connue (location_at). */
function locationFields(ride) {
  const fresh = freshLocation(ride);
  const lastAt = ride.driver_location && ride.driver_location.at
    ? ride.driver_location.at : null;
  return {
    location: fresh,
    location_stale: !fresh,
    location_at: fresh ? fresh.at : lastAt,
    sharing: !!ride.location_sharing,
    alerts: tripAlerts(ride),
  };
}

export default async function handler(req, res) {
  if (handleOptions(req, res)) return;
  if (rejectOversized(req, res)) return;
  const t = requireToken(res);
  if (!t) return;
  const q = req.query || {};

  /* ---------- GET ---------- */
  if (req.method === 'GET') {
    /* Suivi proche par lien de partage. */
    if (typeof q.share === 'string' && q.share) {
      const token = q.share;
      if (token.length < 32 || token.length > 200) {
        return send(res, 404, { ok: false, error: 'Lien de suivi invalide ou expiré.' });
      }
      const share = await getJson('shares/' + hashSecret(token) + '.json', t);
      if (!share || share.revoked ||
          !share.expires_at || share.expires_at <= new Date().toISOString()) {
        return send(res, 404, { ok: false, error: 'Lien de suivi invalide ou expiré.' });
      }
      const ride = await getJson('rides/' + share.ride_id + '.json', t);
      /* Trajet annulé : lien ignoré immédiatement. Trajet terminé :
         le lien ne répond plus 30 minutes après la fin. */
      if (!ride || ride.status === 'cancelled') {
        return send(res, 404, { ok: false, error: 'Lien de suivi invalide ou expiré.' });
      }
      if (ride.trip_status === 'finished' && ride.finished_at &&
          Date.now() - Date.parse(ride.finished_at) > SHARE_AFTER_FINISH_MS) {
        return send(res, 404, { ok: false, error: 'Lien de suivi invalide ou expiré.' });
      }
      const meeting = meetingCoords(ride);
      const dest = destCoords(ride);
      return send(res, 200, Object.assign({
        ok: true,
        from: ride.from,
        to: ride.to,
        meeting: ride.meeting || '',
        meeting_lat: meeting.lat,
        meeting_lng: meeting.lng,
        dest_lat: dest.lat,
        dest_lng: dest.lng,
        trip_status: ride.trip_status || 'idle',
        trip_status_at: ride.trip_status_at || null,
        expires_at: share.expires_at,
      }, locationFields(ride)));
    }

    const rideId = typeof q.ride_id === 'string' ? q.ride_id : '';
    if (!/^[A-Za-z0-9-]+$/.test(rideId)) {
      return send(res, 400, { ok: false, error: 'Identifiant invalide.' });
    }
    const ride = await getJson('rides/' + rideId + '.json', t);
    if (!ride) return send(res, 404, { ok: false, error: 'Trajet introuvable.' });
    const meeting = meetingCoords(ride);
    const dest = destCoords(ride);
    const out = {
      ok: true,
      ride_id: rideId,
      status: ride.status,
      trip_status: ride.trip_status || 'idle',
      trip_status_at: ride.trip_status_at || null,
      meeting_lat: meeting.lat,
      meeting_lng: meeting.lng,
      dest_lat: dest.lat,
      dest_lng: dest.lng,
    };
    /* Position réservée : conducteur, passager confirmé ou admin.
       Un appareil authentifié sans réservation ne reçoit que le public. */
    const adminActor = await resolveAdminActor(req, t);
    const isAdmin = !!adminActor &&
      ['super_admin', 'moderator'].includes(adminActor.role);
    const { id: headerId, secret } = deviceHeaders(req);
    const deviceId = headerId && secret &&
      (await deviceSecretOk(headerId, secret, t)) ? headerId : null;
    let role = null;
    let myBooking = null;
    if (deviceId) {
      const r = await roleFor(ride, deviceId, t);
      role = r.role;
      myBooking = r.booking;
    }
    if (isAdmin || role === 'driver' || role === 'passenger') {
      Object.assign(out, locationFields(ride), {
        role: role || 'admin',
        driver_present_at: ride.driver_present_at || null,
        started_at: ride.started_at || null,
        finished_at: ride.finished_at || null,
      });
      if (role === 'passenger' && myBooking) {
        /* Réservation d'avant le Lot 3 : code généré puis conservé. */
        if (!myBooking.meeting_code) {
          myBooking.meeting_code = newMeetingCode();
          const toSave = Object.assign({}, myBooking);
          delete toSave._pathname;
          await putJson('bookings/' + myBooking.id + '.json', toSave, t).catch(() => {});
        }
        out.my_meeting_code = myBooking.meeting_code;
        out.my_passenger_present_at = myBooking.passenger_present_at || null;
      }
    }
    return send(res, 200, out);
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST, OPTIONS');
    return send(res, 405, { ok: false, error: 'Méthode non autorisée.' });
  }

  /* ---------- POST ---------- */
  const b = readBody(req);
  const action = clean(b.action || q.action, 30);
  const rideId = typeof b.ride_id === 'string' ? b.ride_id : '';
  const driverId = clean(b.driver_id || b.device_id, 60);
  const deviceId = clean(b.device_id || b.driver_id, 60);

  /* Signal d'arrivée historique (sans action). */
  if (!action) {
    const status = clean(b.status, 10);
    if (!/^[A-Za-z0-9-]+$/.test(rideId) || !driverId || !STATUSES.includes(status)) {
      return send(res, 400, { ok: false, error: 'Champs obligatoires manquants ou invalides.' });
    }
    const ride = await loadRideAndAuth(req, res, rideId, driverId, t);
    if (!ride) return;
    const { role } = await roleFor(ride, driverId, t, []);
    if (role !== 'driver') {
      return send(res, 403, { ok: false, error: 'Seul le conducteur peut signaler l’arrivée.' });
    }
    if (ride.status === 'cancelled') {
      return send(res, 400, { ok: false, error: 'Ce trajet est annulé.' });
    }
    if (ride.trip_status === 'in_progress' || ride.trip_status === 'finished') {
      return send(res, 409, { ok: false, error: 'Le trajet a déjà démarré.', code: 'already_started' });
    }
    const previousStatus = ride.trip_status || 'idle';
    ride.trip_status = status;
    ride.trip_status_at = status === 'idle' ? null : new Date().toISOString();
    if (!(await saveRide(res, ride, t))) return;
    /* Lot 4 : conducteur en approche / arrivé -> passagers confirmés
       (centre + push), seulement quand le statut change vraiment. */
    if (status !== previousStatus &&
        (status === 'arriving' || status === 'arrived')) {
      const passengers = await confirmedBookings(rideId, t);
      for (const bk of passengers) {
        await notifyDevice(bk.passenger_id, {
          type: status === 'arrived' ? 'driver_arrived' : 'driver_arriving',
          title: status === 'arrived'
            ? 'Votre conducteur est arrivé' : 'Votre conducteur approche',
          body: rideLabel(ride) + (ride.meeting
            ? ' — rendez-vous : ' + ride.meeting : '') +
            '. Montrez votre code de rendez-vous au conducteur.',
          url: '/', ride_id: rideId, booking_id: bk.id,
        }, t);
      }
    }
    return send(res, 200, { ok: true, trip_status: status, trip_status_at: ride.trip_status_at });
  }

  /* Révocation d'un lien de partage (pas de ride_id requis). */
  if (action === 'revoke_share') {
    const token = typeof b.share_token === 'string' ? b.share_token : '';
    if (!token || token.length < 32 || !deviceId) {
      return send(res, 400, { ok: false, error: 'Champs obligatoires manquants ou invalides.' });
    }
    if (!(await requireDevice(req, res, deviceId, t))) return;
    const path = 'shares/' + hashSecret(token) + '.json';
    const share = await getJson(path, t);
    if (!share) return send(res, 404, { ok: false, error: 'Lien de suivi introuvable.' });
    const accountId = await accountIdForDevice(deviceId, t);
    const isCreator = share.created_by_device_id === deviceId ||
      (accountId && share.created_by_account_id &&
        share.created_by_account_id === accountId);
    if (!isCreator) {
      return send(res, 403, { ok: false, error: 'Seul le créateur peut révoquer ce lien.' });
    }
    if (!share.revoked) {
      share.revoked = true;
      share.revoked_at = new Date().toISOString();
      await putJson(path, share, t);
    }
    return send(res, 200, { ok: true, revoked: true });
  }

  const known = ['share_location', 'stop_sharing', 'confirm_presence',
    'start', 'finish', 'create_share'];
  if (!known.includes(action)) {
    return send(res, 400, { ok: false, error: 'Action inconnue.' });
  }
  const actorId = (action === 'confirm_presence' || action === 'create_share')
    ? deviceId : driverId;
  const ride = await loadRideAndAuth(req, res, rideId, actorId, t);
  if (!ride) return;
  const bookings = await confirmedBookings(rideId, t);
  const { role, booking: myBooking, accountId } =
    await roleFor(ride, actorId, t, bookings);
  const now = new Date().toISOString();

  if (action === 'share_location') {
    if (role !== 'driver') {
      return send(res, 403, { ok: false, error: 'Seul le conducteur peut partager sa position.' });
    }
    if (ride.status === 'cancelled' || ride.trip_status === 'finished') {
      return send(res, 400, { ok: false, error: 'Ce trajet est terminé ou annulé.' });
    }
    if (bookings.length === 0) {
      return send(res, 403, {
        ok: false,
        error: 'Partage de position possible seulement avec une réservation confirmée.',
        code: 'no_confirmed_booking',
      });
    }
    const coords = validGuineaCoords(b.lat, b.lng, true);
    if (!coords) {
      return send(res, 400, { ok: false, error: 'Position invalide (hors de la zone Guinée).' });
    }
    let accuracy = null;
    if (b.accuracy !== undefined && b.accuracy !== null) {
      accuracy = finiteNumber(b.accuracy);
      if (accuracy === null || accuracy < 0 || accuracy > 10000) {
        return send(res, 400, { ok: false, error: 'Précision GPS invalide.' });
      }
    }
    /* Un envoi toutes les 5 secondes au plus par trajet. */
    if (rateLimited('loc:' + rideId, 1, 5000)) {
      return send(res, 429, { ok: false, error: 'Position envoyée trop souvent.', code: 'location_rate_limited' });
    }
    const loc = { lat: coords.lat, lng: coords.lng, accuracy, at: now };
    /* prev_location = ancre d'arrêt : elle ne bouge que si le conducteur
       s'est déplacé d'au moins 50 m depuis elle. Ainsi, rester sur place
       plus de 10 minutes déclenche l'alerte stopped_long, même avec des
       envois fréquents. */
    const prev = ride.prev_location;
    const prevCoords = prev ? validGuineaCoords(prev.lat, prev.lng, true) : null;
    if (!prevCoords || haversineKm(prevCoords, coords) >= 0.05) {
      ride.prev_location = loc;
    }
    ride.driver_location = loc;
    ride.location_sharing = true;
    if (!(await saveRide(res, ride, t))) return;
    return send(res, 200, { ok: true, sharing: true, location: loc, trip_status: ride.trip_status || 'idle' });
  }

  if (action === 'stop_sharing') {
    if (role !== 'driver') {
      return send(res, 403, { ok: false, error: 'Seul le conducteur peut arrêter le partage.' });
    }
    clearRideLocation(ride);
    if (!(await saveRide(res, ride, t))) return;
    return send(res, 200, { ok: true, sharing: false });
  }

  if (action === 'confirm_presence') {
    if (ride.status === 'cancelled' || ride.trip_status === 'finished') {
      return send(res, 400, { ok: false, error: 'Ce trajet est terminé ou annulé.' });
    }
    if (role === 'driver') {
      if (!ride.driver_present_at) ride.driver_present_at = now;
      if (!(await saveRide(res, ride, t))) return;
      return send(res, 200, { ok: true, role, driver_present_at: ride.driver_present_at, trip_status: ride.trip_status || 'idle' });
    }
    if (role === 'passenger' && myBooking) {
      if (!myBooking.passenger_present_at) {
        myBooking.passenger_present_at = now;
        const toSave = Object.assign({}, myBooking);
        delete toSave._pathname;
        await putJson('bookings/' + myBooking.id + '.json', toSave, t);
      }
      return send(res, 200, { ok: true, role, passenger_present_at: myBooking.passenger_present_at, trip_status: ride.trip_status || 'idle' });
    }
    return send(res, 403, { ok: false, error: 'Seuls le conducteur et un passager confirmé peuvent confirmer leur présence.' });
  }

  if (action === 'start') {
    if (role !== 'driver') {
      return send(res, 403, { ok: false, error: 'Seul le conducteur peut démarrer le trajet.' });
    }
    if (ride.trip_status === 'in_progress') {
      return send(res, 200, { ok: true, already: true, trip_status: 'in_progress', started_at: ride.started_at || null });
    }
    if (ride.status === 'cancelled' || ride.trip_status === 'finished') {
      return send(res, 400, { ok: false, error: 'Ce trajet est terminé ou annulé.' });
    }
    if (ride.trip_status !== 'arrived' && ride.trip_status !== 'arriving') {
      return send(res, 409, {
        ok: false,
        error: 'Signalez d’abord votre arrivée au point de rendez-vous.',
        code: 'not_arrived',
      });
    }
    /* Anti-force-brute sur le code à 4 chiffres. */
    if (rateLimited('start:' + rideId, 10, 10 * 60 * 1000)) {
      return send(res, 429, { ok: false, error: 'Trop de tentatives. Réessayez dans quelques minutes.' });
    }
    let code = b.code;
    if (typeof code === 'number' && Number.isInteger(code)) {
      code = String(code).padStart(4, '0');
    }
    code = typeof code === 'string' ? code.trim() : '';
    const match = /^\d{4}$/.test(code) && bookings.some((bk) =>
      bk.meeting_code === code && bk.passenger_present_at);
    if (!match) {
      /* Réponse générique : ne révèle ni quel code ni quelle condition manque. */
      return send(res, 403, {
        ok: false,
        error: 'Code de rendez-vous incorrect ou présence du passager non confirmée.',
        code: 'bad_meeting_code',
      });
    }
    ride.trip_status = 'in_progress';
    ride.trip_status_at = now;
    ride.started_at = now;
    if (!(await saveRide(res, ride, t))) return;
    return send(res, 200, { ok: true, trip_status: 'in_progress', started_at: now });
  }

  if (action === 'finish') {
    if (role !== 'driver') {
      return send(res, 403, { ok: false, error: 'Seul le conducteur peut terminer le trajet.' });
    }
    if (ride.trip_status === 'finished') {
      return send(res, 200, { ok: true, already: true, trip_status: 'finished', finished_at: ride.finished_at || null });
    }
    if (ride.trip_status !== 'in_progress') {
      return send(res, 409, { ok: false, error: 'Le trajet n’est pas en cours.', code: 'not_in_progress' });
    }
    ride.trip_status = 'finished';
    ride.trip_status_at = now;
    ride.finished_at = now;
    clearRideLocation(ride);
    if (!(await saveRide(res, ride, t))) return;
    for (const bk of bookings) {
      if (!bk.completed_at) {
        bk.completed_at = now;
        const toSave = Object.assign({}, bk);
        delete toSave._pathname;
        await putJson('bookings/' + bk.id + '.json', toSave, t).catch(() => {});
      }
    }
    return send(res, 200, { ok: true, trip_status: 'finished', finished_at: now, sharing: false });
  }

  if (action === 'create_share') {
    if (role !== 'driver' && role !== 'passenger') {
      return send(res, 403, { ok: false, error: 'Seuls le conducteur et un passager confirmé peuvent créer un lien de suivi.' });
    }
    if (ride.status === 'cancelled' || ride.trip_status === 'finished') {
      return send(res, 400, { ok: false, error: 'Ce trajet est terminé ou annulé.' });
    }
    if (rateLimited('share:' + actorId, 20, 60 * 60 * 1000)) {
      return send(res, 429, { ok: false, error: 'Trop de liens de suivi créés. Réessayez plus tard.' });
    }
    const token = newSecret();
    const expiresAt = new Date(Date.now() + SHARE_TTL_MS).toISOString();
    await putJson('shares/' + hashSecret(token) + '.json', {
      ride_id: rideId,
      created_by_role: role,
      created_by_device_id: actorId,
      created_by_account_id: accountId || null,
      created_at: now,
      expires_at: expiresAt,
      revoked: false,
    }, t);
    return send(res, 200, { ok: true, share_token: token, expires_at: expiresAt });
  }

  return send(res, 400, { ok: false, error: 'Action inconnue.' });
}
