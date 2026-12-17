// Yaaden — trajets partagés.
// GET /api/rides : trajets actifs à venir (filtres : id, driver_id, scope,
//   from, to). La vue publique n'expose ni driver_id ni le téléphone du
//   conducteur ; le téléphone n'apparaît que pour le conducteur lui-même,
//   l'admin, ou un passager ayant une réservation confirmée sur le trajet
//   (appareil authentifié par son jeton secret, en-têtes x-device-*).
// POST /api/rides : publier un trajet (conducteur vérifié + jeton secret).
// DELETE /api/rides?id=<id> : le conducteur annule son trajet (jeton secret,
//   idempotent) ; avec le code admin, suppression définitive.
import { send, handleOptions, requireToken, clean, newId, readBody,
  rejectOversized, validPhone, validId,
  getJson, putJson, delBlob, listJson, todayISO,
  deviceHeaders, deviceSecretOk, requireDevice, rateLimited, clientIp,
  logAdmin, driverKey, documentExpiryInfo, ratingsByDriver,
  blockedDriverKeys, accountIdForDevice, verificationForDevice,
  placeCoords, validGuineaCoords, meetingCoords, destCoords,
  clearRideLocation, resolveAdminActor, insuranceStatus, activeBan } from './_lib.js';
import { vehicleSummary } from './verifications.js';
import { notifyDevice, addSystemMessage, rideLabel } from './_notify.js';

const SCOPES = ['ville', 'inter'];
const MAX = { driver_id: 60, name: 80, phone: 30, plate: 20, place: 40,
  date: 10, time: 5, car: 80, meeting: 120, desc: 500 };

/* Vue d'un trajet. Par défaut publique : sans driver_id ni téléphone.
   opts.phone : inclure le téléphone (conducteur, admin, passager réservé).
   opts.mine : marquer le trajet comme appartenant à l'appareil authentifié. */
function publicRide(r, verifiedMap, opts) {
  const o = opts || {};
  const v = verifiedMap[r.driver_id];
  const rating = (o.ratings && o.ratings[r.driver_id]) || null;
  const out = {
    id: r.id,
    created_at: r.created_at,
    driver: r.driver,
    driver_key: driverKey(r.driver_id),
    rating_avg: rating ? rating.avg : null,
    rating_count: rating ? rating.count : 0,
    vehicle: vehicleSummary(v),
    plate: r.plate || '',
    verified: v ? v.status === 'verified' : false,
    /* Lot 5 : état documentaire d'assurance, sans promesse de
       couverture (jamais le numéro de police). */
    insurance_status: insuranceStatus(v),
    insurance_expiry: (v && v.insurance_expiry) || '',
    type: r.type,
    from: r.from,
    to: r.to,
    date: r.date,
    time: r.time,
    price: r.price,
    seats: r.seats,
    seats_left: r.seats_left,
    options: r.options || [],
    meeting: r.meeting || '',
    /* Lot 3 : point de rendez-vous + destination (coordonnées publiques,
       jamais la position du conducteur). */
    meeting_lat: meetingCoords(r).lat,
    meeting_lng: meetingCoords(r).lng,
    dest_lat: destCoords(r).lat,
    dest_lng: destCoords(r).lng,
    desc: r.desc || '',
    car: r.car || '',
    status: r.status,
    trip_status: r.trip_status || 'idle',
    trip_status_at: r.trip_status_at || null,
    mine: !!o.mine,
  };
  if (o.phone) out.phone = r.phone;
  return out;
}

/* Appareil authentifié de la requête (ou null). */
async function authedDevice(req, t) {
  const { id, secret } = deviceHeaders(req);
  if (!id || !secret) return null;
  return (await deviceSecretOk(id, secret, t)) ? id : null;
}

/* Trajets sur lesquels cet appareil a une réservation confirmée. */
async function bookedRideIds(deviceId, t) {
  if (!deviceId) return new Set();
  const all = await listJson('bookings/', t);
  return new Set(all
    .filter((b) => b.passenger_id === deviceId && b.status === 'confirmed')
    .map((b) => b.ride_id));
}

export default async function handler(req, res) {
  if (handleOptions(req, res)) return;
  if (rejectOversized(req, res)) return;
  const t = requireToken(res);
  if (!t) return;

  /* ---------- GET : liste ou trajet unique ---------- */
  if (req.method === 'GET') {
    const q = req.query || {};
    const id = typeof q.id === 'string' ? q.id : '';
    const driverId = clean(q.driver_id, MAX.driver_id);
    const scope = clean(q.scope, 10);
    const from = clean(q.from, MAX.place);
    const to = clean(q.to, MAX.place);
    try {
      const adminActor = q.all === '1' ? await resolveAdminActor(req, t) : null;
      const adminAll = !!adminActor;
      const me = adminAll ? null : await authedDevice(req, t);
      // « Mes trajets » exige le jeton secret du conducteur.
      if (driverId && !adminAll && me !== driverId) {
        return send(res, 401, { ok: false, error: 'Session d’appareil invalide. Rouvrez l’application puis réessayez.', code: 'bad_device_secret' });
      }
      const verifications = await listJson('verifications/', t);
      const verifiedMap = {};
      verifications.forEach((v) => { verifiedMap[v.driver_id] = v; });
      const booked = await bookedRideIds(me, t);
      const ratings = await ratingsByDriver(t);
      const blocked = me ? await blockedDriverKeys(me, t) : [];
      const myAccount = me ? await accountIdForDevice(me, t) : null;
      const view = (r) => publicRide(r, verifiedMap, {
        mine: !!me && (r.driver_id === me || (myAccount && r.account_id === myAccount)),
        phone: adminAll || (!!me && (r.driver_id === me || booked.has(r.id))),
        ratings,
      });
      if (id) {
        if (!/^[A-Za-z0-9-]+$/.test(id)) {
          return send(res, 400, { ok: false, error: 'Identifiant invalide.' });
        }
        const r = await getJson('rides/' + id + '.json', t);
        if (!r) return send(res, 404, { ok: false, error: 'Trajet introuvable.' });
        if (!adminAll && me && r.driver_id !== me && !booked.has(r.id) &&
            blocked.includes(driverKey(r.driver_id))) {
          return send(res, 404, { ok: false, error: 'Trajet introuvable.' });
        }
        return send(res, 200, { ok: true, ride: view(r) });
      }
      const all = await listJson('rides/', t);
      const today = todayISO();
      const rides = all
        .filter((r) => {
          if (driverId) {
            /* Mes trajets, y compris publiés depuis un autre appareil
               lié au même compte. */
            return r.driver_id === driverId ||
              (!!myAccount && r.account_id && r.account_id === myAccount);
          }
          if (adminAll) return true;
          if (r.status !== 'active') return false;
          if (r.date < today) return false;
          if ((r.seats_left ?? r.seats) <= 0) return false;
          /* Conducteurs bloqués par cet appareil : trajets masqués. */
          if (blocked.includes(driverKey(r.driver_id))) return false;
          return true;
        })
        .filter((r) => (!scope || r.type === scope) && (!from || r.from === from) && (!to || r.to === to))
        .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))
        .map(view);
      return send(res, 200, { ok: true, rides });
    } catch (e) {
      console.error('rides: lecture impossible', e);
      return send(res, 500, { ok: false, error: 'Lecture impossible pour le moment.' });
    }
  }

  /* ---------- POST : publier ---------- */
  if (req.method === 'POST') {
    const b = readBody(req);
    const driverId = clean(b.driver_id, MAX.driver_id);
    const driver = clean(b.driver, MAX.name);
    const phone = clean(b.phone, MAX.phone);
    const type = clean(b.type, 10);
    const from = clean(b.from, MAX.place);
    const to = clean(b.to, MAX.place);
    const date = clean(b.date, MAX.date);
    const time = clean(b.time, MAX.time);
    const car = clean(b.car, MAX.car);
    const meeting = clean(b.meeting, MAX.meeting);
    const desc = clean(b.desc, MAX.desc);
    const seats = Number(b.seats);
    const price = Number(b.price);
    const options = Array.isArray(b.options)
      ? b.options.filter((o) => ['clim', 'bagages', 'musique'].includes(o)) : [];
    /* Lot 3 : point de rendez-vous optionnel, validé dans la boîte Guinée.
       Les deux coordonnées ensemble, ou aucune (défaut : lieu de départ). */
    const hasMeetingLat = b.meeting_lat !== undefined && b.meeting_lat !== null && b.meeting_lat !== '';
    const hasMeetingLng = b.meeting_lng !== undefined && b.meeting_lng !== null && b.meeting_lng !== '';
    let meetingPoint = null;
    if (hasMeetingLat || hasMeetingLng) {
      meetingPoint = (hasMeetingLat && hasMeetingLng)
        ? validGuineaCoords(b.meeting_lat, b.meeting_lng, false) : null;
      if (!meetingPoint) {
        return send(res, 400, { ok: false, error: 'Point de rendez-vous invalide (coordonnées en Guinée attendues).' });
      }
    }

    if (!validId(driverId) || !driver || !validPhone(phone) || !SCOPES.includes(type) || !from || !to || from === to) {
      return send(res, 400, { ok: false, error: 'Champs obligatoires manquants ou invalides.' });
    }
    if (!(await requireDevice(req, res, driverId, t))) return;
    if (await activeBan(driverId, t)) {
      return send(res, 403, { ok: false,
        error: 'Votre compte est suspendu par l’équipe Yaaden. Contactez le support.',
        code: 'banned' });
    }
    if (rateLimited('publish:' + driverId, 20, 60 * 60 * 1000) ||
        rateLimited('publish-ip:' + clientIp(req), 60, 60 * 60 * 1000)) {
      return send(res, 429, { ok: false, error: 'Trop de publications. Réessayez plus tard.' });
    }
    const dateParts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
    const realDate = dateParts && (() => {
      const d = new Date(Date.UTC(+dateParts[1], +dateParts[2] - 1, +dateParts[3]));
      return d.getUTCFullYear() === +dateParts[1] && d.getUTCMonth() === +dateParts[2] - 1 && d.getUTCDate() === +dateParts[3];
    })();
    if (!realDate || date < todayISO()) {
      return send(res, 400, { ok: false, error: 'Date invalide (choisissez aujourd’hui ou après).' });
    }
    const timeParts = /^(\d{2}):(\d{2})$/.exec(time);
    if (!timeParts || +timeParts[1] > 23 || +timeParts[2] > 59) {
      return send(res, 400, { ok: false, error: 'Heure invalide.' });
    }
    if (!Number.isInteger(seats) || seats < 1 || seats > 8) {
      return send(res, 400, { ok: false, error: 'Nombre de places invalide (1 à 8).' });
    }
    if (!Number.isInteger(price) || price < 1000 || price > 2000000) {
      return send(res, 400, { ok: false, error: 'Prix invalide.' });
    }

    // Porte de confiance : pas de publication sans identité vérifiée.
    const verif = await verificationForDevice(driverId, t);
    if (!verif || verif.status !== 'verified') {
      return send(res, 403, { ok: false, error: 'Vérification requise : faites vérifier votre identité avant de publier.', code: 'not_verified' });
    }
    /* Document requis expiré (permis, carte grise, assurance) :
       publication bloquée jusqu'à renouvellement + re-revue. */
    const expiry = documentExpiryInfo(verif);
    if (expiry.expired.length) {
      const labels = { license: 'permis de conduire', registration: 'carte grise', insurance: 'assurance' };
      return send(res, 403, {
        ok: false,
        error: 'Document expiré : ' + expiry.expired.map((d) => labels[d] || d).join(', ') +
          '. Renouvelez-le puis mettez à jour votre vérification (Profil) avant de publier.',
        code: 'document_expired',
        documents_expired: expiry.expired,
      });
    }

    const id = newId();
    const ride = {
      id,
      created_at: new Date().toISOString(),
      driver_id: driverId,
      account_id: verif.account_id || (await accountIdForDevice(driverId, t)) || null,
      driver,
      phone,
      plate: verif.plate || '',
      type,
      from,
      to,
      date,
      time,
      price,
      seats,
      seats_left: seats,
      version: 1,
      options,
      meeting,
      meeting_lat: meetingPoint ? meetingPoint.lat
        : (placeCoords(from) ? placeCoords(from).lat : null),
      meeting_lng: meetingPoint ? meetingPoint.lng
        : (placeCoords(from) ? placeCoords(from).lng : null),
      dest_lat: placeCoords(to) ? placeCoords(to).lat : null,
      dest_lng: placeCoords(to) ? placeCoords(to).lng : null,
      location_sharing: false,
      desc,
      car,
      status: 'active',
      trip_status: 'idle',
      trip_status_at: null,
    };
    try {
      await putJson('rides/' + id + '.json', ride, t);
      const verifiedMap = {};
      verifiedMap[driverId] = verif;
      if (verif.driver_id) verifiedMap[verif.driver_id] = verif;
      return send(res, 200, { ok: true, ride: publicRide(ride, verifiedMap, { mine: true, phone: true, ratings: await ratingsByDriver(t) }) });
    } catch (e) {
      console.error('rides: publication impossible', e);
      return send(res, 500, { ok: false, error: 'Publication impossible pour le moment.' });
    }
  }

  /* ---------- DELETE : annuler (conducteur) ou supprimer (admin) ---------- */
  if (req.method === 'DELETE') {
    const q = req.query || {};
    const id = typeof q.id === 'string' ? q.id : '';
    if (!/^[A-Za-z0-9-]+$/.test(id)) {
      return send(res, 400, { ok: false, error: 'Identifiant invalide.' });
    }
    const ride = await getJson('rides/' + id + '.json', t);
    if (!ride) return send(res, 404, { ok: false, error: 'Trajet introuvable.' });
    const adminActor = await resolveAdminActor(req, t);
    if (adminActor && ['super_admin', 'moderator'].includes(adminActor.role)) {
      try {
        /* Lot 4 : prévenir les passagers confirmés avant suppression. */
        const before = await listJson('bookings/', t);
        for (const bk of before.filter((x) => x.ride_id === id && x.status === 'confirmed')) {
          await notifyDevice(bk.passenger_id, {
            type: 'ride_cancelled', title: 'Trajet annulé',
            body: 'Le trajet ' + rideLabel(ride) +
              ' a été annulé par l’équipe Yaaden. Cherchez un autre départ dans l’application.',
            url: '/', ride_id: id, booking_id: bk.id,
          }, t);
        }
        await delBlob('rides/' + id + '.json', t);
        const bookings = await listJson('bookings/', t);
        for (const bk of bookings.filter((x) => x.ride_id === id)) {
          await delBlob(bk._pathname, t).catch(() => {});
        }
        /* Lot 3 : les liens de partage du trajet supprimé disparaissent. */
        const shares = await listJson('shares/', t);
        for (const sh of shares.filter((x) => x.ride_id === id)) {
          if (sh._pathname) await delBlob(sh._pathname, t).catch(() => {});
        }
        await logAdmin('ride_deleted', { ride_id: id, driver_id: ride.driver_id }, t, adminActor);
        return send(res, 200, { ok: true });
      } catch (e) {
        console.error('rides: suppression impossible', e);
        return send(res, 500, { ok: false, error: 'Suppression impossible.' });
      }
    }
    const b = readBody(req);
    const driverId = clean(b.driver_id, MAX.driver_id);
    if (!driverId) {
      return send(res, 403, { ok: false, error: 'Seul le conducteur peut annuler ce trajet.' });
    }
    if (!(await requireDevice(req, res, driverId, t))) return;
    const myAccount = await accountIdForDevice(driverId, t);
    if (driverId !== ride.driver_id &&
        !(myAccount && ride.account_id && ride.account_id === myAccount)) {
      return send(res, 403, { ok: false, error: 'Seul le conducteur peut annuler ce trajet.' });
    }
    if (ride.status === 'cancelled') {
      /* Lot 3 : même en annulation répétée, aucune position ne subsiste. */
      if (ride.driver_location || ride.prev_location || ride.location_sharing) {
        clearRideLocation(ride);
        await putJson('rides/' + id + '.json', ride, t).catch(() => {});
      }
      return send(res, 200, { ok: true, already: true });
    }
    ride.status = 'cancelled';
    ride.cancelled_at = new Date().toISOString();
    /* Lot 3 : annulation = partage arrêté, positions supprimées ;
       les liens de partage sont ignorés par GET /api/trip-status?share=
       (trajet annulé refusé). */
    clearRideLocation(ride);
    ride.version = (ride.version || 1) + 1;
    try {
      await putJson('rides/' + id + '.json', ride, t);
      /* Lot 4 : prévenir chaque passager confirmé (centre + push + fil). */
      const all = await listJson('bookings/', t);
      for (const bk of all.filter((x) => x.ride_id === id && x.status === 'confirmed')) {
        await addSystemMessage(bk,
          'Le conducteur a annulé ce trajet (' + rideLabel(ride) + '). ' +
          'Ce fil reste lisible mais fermé aux nouveaux messages. ' +
          'Aucun paiement n’est dû pour un trajet annulé.', t);
        await notifyDevice(bk.passenger_id, {
          type: 'ride_cancelled', title: 'Trajet annulé par le conducteur',
          body: 'Le trajet ' + rideLabel(ride) +
            ' est annulé. Cherchez un autre départ dans l’application.',
          url: '/', ride_id: id, booking_id: bk.id,
        }, t);
      }
      return send(res, 200, { ok: true });
    } catch (e) {
      console.error('rides: annulation impossible', e);
      return send(res, 500, { ok: false, error: 'Annulation impossible pour le moment.' });
    }
  }

  res.setHeader('Allow', 'GET, POST, DELETE, OPTIONS');
  return send(res, 405, { ok: false, error: 'Méthode non autorisée.' });
}
