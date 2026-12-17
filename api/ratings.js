// Yaaden — notes et avis après trajet (Lot 2).
// POST /api/ratings {booking_id, passenger_id, stars 1-5, comment?} :
//   jeton secret d'appareil exigé, réservation confirmée du passager,
//   trajet terminé (date passée, signal « arrivé », ou trajet
//   terminé via le Lot 3 : trip_status finished / completed_at), un seul avis par
//   réservation (409 si doublon).
// GET /api/ratings?driver_key=<clé> ou ?ride_id=<id> : avis publics du
//   conducteur (prénom, étoiles, commentaire, date — jamais de téléphone
//   ni d'identifiant passager) + moyenne et nombre d'avis.
import { send, handleOptions, requireToken, clean, readBody,
  rejectOversized, getJson, putJson, listJson, todayISO,
  requireDevice, rateLimited, driverKey, accountIdForDevice } from './_lib.js';

function publicRating(r) {
  return {
    first_name: r.first_name || 'Passager',
    stars: r.stars,
    comment: r.comment || '',
    created_at: r.created_at,
  };
}

export default async function handler(req, res) {
  if (handleOptions(req, res)) return;
  if (rejectOversized(req, res)) return;
  const t = requireToken(res);
  if (!t) return;

  if (req.method === 'GET') {
    const q = req.query || {};
    let key = clean(q.driver_key, 64).toLowerCase();
    const rideId = typeof q.ride_id === 'string' ? q.ride_id : '';
    try {
      if (!key && rideId) {
        if (!/^[A-Za-z0-9-]+$/.test(rideId)) {
          return send(res, 400, { ok: false, error: 'Trajet invalide.' });
        }
        const ride = await getJson('rides/' + rideId + '.json', t);
        if (!ride) return send(res, 404, { ok: false, error: 'Trajet introuvable.' });
        key = driverKey(ride.driver_id);
      }
      if (!/^[a-f0-9]{16,64}$/.test(key)) {
        return send(res, 400, { ok: false, error: 'Indiquez driver_key ou ride_id.' });
      }
      const all = await listJson('ratings/', t);
      const mine = all.filter((r) => r.driver_key === key);
      const count = mine.length;
      const avg = count
        ? Math.round((mine.reduce((s, r) => s + r.stars, 0) / count) * 10) / 10
        : null;
      return send(res, 200, {
        ok: true,
        rating_avg: avg,
        rating_count: count,
        ratings: mine.slice(0, 50).map(publicRating),
      });
    } catch (e) {
      console.error('ratings: lecture impossible', e);
      return send(res, 500, { ok: false, error: 'Lecture impossible pour le moment.' });
    }
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST, OPTIONS');
    return send(res, 405, { ok: false, error: 'Méthode non autorisée.' });
  }

  const b = readBody(req);
  const bookingId = typeof b.booking_id === 'string' ? b.booking_id : '';
  const passengerId = clean(b.passenger_id, 60);
  const stars = Number(b.stars);
  const comment = clean(b.comment, 500);
  if (!/^[A-Za-z0-9-]+$/.test(bookingId) || !passengerId) {
    return send(res, 400, { ok: false, error: 'Réservation invalide.' });
  }
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) {
    return send(res, 400, { ok: false, error: 'Note invalide (1 à 5 étoiles).' });
  }
  if (!(await requireDevice(req, res, passengerId, t))) return;
  if (rateLimited('rating:' + passengerId, 20, 60 * 60 * 1000)) {
    return send(res, 429, { ok: false, error: 'Trop d’avis. Réessayez plus tard.' });
  }
  try {
    const booking = await getJson('bookings/' + bookingId + '.json', t);
    if (!booking) return send(res, 404, { ok: false, error: 'Réservation introuvable.' });
    /* Le passager peut noter depuis un autre appareil lié au même compte. */
    const myAccount = await accountIdForDevice(passengerId, t);
    const owns = booking.passenger_id === passengerId ||
      (myAccount && booking.account_id && booking.account_id === myAccount);
    if (!owns) {
      return send(res, 403, { ok: false, error: 'Seul le passager de cette réservation peut noter.' });
    }
    if (booking.status !== 'confirmed') {
      return send(res, 400, { ok: false, error: 'Cette réservation n’est pas confirmée.' });
    }
    const ride = await getJson('rides/' + booking.ride_id + '.json', t);
    if (!ride) return send(res, 404, { ok: false, error: 'Trajet introuvable.' });
    const finished = ride.date < todayISO() ||
      ride.trip_status === 'arrived' ||
      ride.trip_status === 'completed' ||
      /* Lot 3 : fin de trajet explicite (action finish). */
      ride.trip_status === 'finished' ||
      !!booking.completed_at;
    if (!finished) {
      return send(res, 400, {
        ok: false,
        error: 'Vous pourrez noter le conducteur après le trajet.',
        code: 'trip_not_finished',
      });
    }
    /* Un seul avis par réservation : le nom de fichier est la réservation. */
    const existing = await getJson('ratings/' + bookingId + '.json', t);
    if (existing) {
      return send(res, 409, { ok: false, error: 'Vous avez déjà noté ce trajet.', code: 'duplicate_rating' });
    }
    const rating = {
      id: bookingId,
      booking_id: bookingId,
      ride_id: ride.id,
      driver_id: ride.driver_id,
      driver_key: driverKey(ride.driver_id),
      passenger_id: booking.passenger_id,
      account_id: booking.account_id || myAccount || null,
      first_name: clean(String(booking.passenger_name || '').split(/\s+/)[0], 40) || 'Passager',
      stars,
      comment,
      created_at: new Date().toISOString(),
    };
    await putJson('ratings/' + bookingId + '.json', rating, t);
    const all = await listJson('ratings/', t);
    const mine = all.filter((r) => r.driver_id === ride.driver_id);
    const avg = Math.round((mine.reduce((s, r) => s + r.stars, 0) / mine.length) * 10) / 10;
    return send(res, 200, { ok: true, rating: publicRating(rating), rating_avg: avg, rating_count: mine.length });
  } catch (e) {
    console.error('ratings: avis impossible', e);
    return send(res, 500, { ok: false, error: 'Avis impossible pour le moment.' });
  }
}
