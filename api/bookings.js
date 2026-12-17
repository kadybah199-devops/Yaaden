// Yaaden — réservations partagées.
// GET /api/bookings?passenger_id=<id> : réservations d'un passager (jeton secret).
// GET /api/bookings?ride_id=<id>&driver_id=<id> : réservations d'un trajet
//   (conducteur authentifié par jeton secret, ou code admin).
// POST /api/bookings : réserver des places (jeton secret, anti-doublon,
//   limitation de débit, places recalculées depuis les réservations).
// DELETE /api/bookings?id=<id> : annuler (passager authentifié ou admin,
//   idempotent : les places ne sont rendues qu'une fois).
import { send, handleOptions, requireToken, adminOk, clean, newId, readBody,
  rejectOversized, validPhone,
  getJson, putJson, listJson, todayISO,
  requireDevice, rateLimited, clientIp, logAdmin,
  accountFromSession, accountIdForDevice, driverKey, blockedDriverKeys,
  pgEnabled, withTransaction, lockRide, lockBooking,
  newMeetingCode, meetingCoords, destCoords } from './_lib.js';

const MAX = { id: 60, name: 80, phone: 30 };
const MAX_ACTIVE_BOOKINGS = 10;

/* Vue d'une réservation. Le code de rendez-vous (Lot 3) n'est inclus
   que pour le passager propriétaire (opts.owner) : jamais pour le
   conducteur, l'admin en liste passager, ni le public. */
function publicBooking(b, opts) {
  const out = {
    id: b.id,
    created_at: b.created_at,
    ride_id: b.ride_id,
    passenger_name: b.passenger_name,
    passenger_phone: b.passenger_phone,
    /* Téléphone vérifié par OTP au moment de la réservation (Lot 2) :
       information pour le conducteur, jamais un blocage. */
    passenger_verified: !!b.passenger_verified,
    seats: b.seats,
    status: b.status,
    passenger_present_at: b.passenger_present_at || null,
    completed_at: b.completed_at || null,
  };
  if (opts && opts.owner) out.meeting_code = b.meeting_code || null;
  return out;
}

/* Résumé du trajet joint aux réservations du passager (permet d'afficher
   et de noter un trajet passé, absent de la liste publique). */
function rideSummary(r) {
  if (!r) return null;
  return {
    id: r.id, from: r.from, to: r.to, date: r.date, time: r.time,
    driver: r.driver, driver_key: driverKey(r.driver_id),
    plate: r.plate || '', price: r.price, seats: r.seats,
    seats_left: r.seats_left, type: r.type, car: r.car || '',
    meeting: r.meeting || '',
    meeting_lat: meetingCoords(r).lat, meeting_lng: meetingCoords(r).lng,
    dest_lat: destCoords(r).lat, dest_lng: destCoords(r).lng,
    status: r.status,
    trip_status: r.trip_status || 'idle', phone: r.phone || '',
  };
}

/* Places confirmées sur un trajet, recalculées depuis les réservations.
   C'est la source de vérité : seats_left du trajet en est déduit, ce qui
   rend les annulations idempotentes et corrige toute dérive. */
async function confirmedSeats(rideId, t) {
  const all = await listJson('bookings/', t);
  return all
    .filter((b) => b.ride_id === rideId && b.status === 'confirmed')
    .reduce((sum, b) => sum + (b.seats || 0), 0);
}

async function syncSeatsLeft(ride, t) {
  const taken = await confirmedSeats(ride.id, t);
  ride.seats_left = Math.max(0, ride.seats - taken);
  ride.version = (ride.version || 1) + 1;
  await putJson('rides/' + ride.id + '.json', ride, t);
  return ride.seats_left;
}

export default async function handler(req, res) {
  if (handleOptions(req, res)) return;
  if (rejectOversized(req, res)) return;
  const t = requireToken(res);
  if (!t) return;

  if (req.method === 'GET') {
    const q = req.query || {};
    const passengerId = clean(q.passenger_id, MAX.id);
    const rideId = typeof q.ride_id === 'string' ? q.ride_id : '';
    const driverId = clean(q.driver_id, MAX.id);
    try {
      if (rideId) {
        if (!/^[A-Za-z0-9-]+$/.test(rideId) || !driverId) {
          return send(res, 400, { ok: false, error: 'Paramètres invalides.' });
        }
        const ride = await getJson('rides/' + rideId + '.json', t);
        if (!ride) return send(res, 404, { ok: false, error: 'Trajet introuvable.' });
        if (!adminOk(req)) {
          if (!(await requireDevice(req, res, driverId, t))) return;
          const myAccount = await accountIdForDevice(driverId, t);
          if (ride.driver_id !== driverId &&
              !(myAccount && ride.account_id && ride.account_id === myAccount)) {
            return send(res, 403, { ok: false, error: 'Seul le conducteur voit ces réservations.' });
          }
        }
        const all = await listJson('bookings/', t);
        const list = all.filter((b) => b.ride_id === rideId && b.status === 'confirmed')
          .map(publicBooking);
        return send(res, 200, { ok: true, bookings: list });
      }
      if (!passengerId) {
        return send(res, 400, { ok: false, error: 'Indiquez passenger_id ou ride_id.' });
      }
      const isAdminList = adminOk(req);
      if (!isAdminList && !(await requireDevice(req, res, passengerId, t))) return;
      const all = await listJson('bookings/', t);
      /* Réservations de l'appareil + celles du compte lié (autre appareil). */
      const myAccount = await accountIdForDevice(passengerId, t);
      const mine = all.filter((b) => b.status === 'confirmed' &&
        (b.passenger_id === passengerId ||
          (myAccount && b.account_id && b.account_id === myAccount)));
      const list = [];
      for (const b of mine) {
        /* Réservations d'avant le Lot 3 : code généré à la première
           lecture par le passager propriétaire, puis conservé. */
        if (!isAdminList && !b.meeting_code) {
          b.meeting_code = newMeetingCode();
          await putJson('bookings/' + b.id + '.json', b, t).catch(() => {});
        }
        const ride = await getJson('rides/' + b.ride_id + '.json', t);
        list.push(Object.assign(publicBooking(b, { owner: !isAdminList }),
          { ride: rideSummary(ride) }));
      }
      return send(res, 200, { ok: true, bookings: list });
    } catch (e) {
      console.error('bookings: lecture impossible', e);
      return send(res, 500, { ok: false, error: 'Lecture impossible pour le moment.' });
    }
  }

  if (req.method === 'POST') {
    const b = readBody(req);
    const rideId = typeof b.ride_id === 'string' ? b.ride_id : '';
    const passengerId = clean(b.passenger_id, MAX.id);
    const passengerName = clean(b.passenger_name, MAX.name);
    const passengerPhone = clean(b.passenger_phone, MAX.phone);
    const seats = Number(b.seats);
    if (!/^[A-Za-z0-9-]+$/.test(rideId) || !passengerId || !passengerName || !validPhone(passengerPhone)) {
      return send(res, 400, { ok: false, error: 'Champs obligatoires manquants ou invalides.' });
    }
    if (!Number.isInteger(seats) || seats < 1 || seats > 8) {
      return send(res, 400, { ok: false, error: 'Nombre de places invalide (1 à 8).' });
    }
    /* Postgres : toute la réservation en transaction, verrou exclusif
       sur la ligne du trajet — la dernière place ne peut être vendue
       qu'une fois, même en réservations simultanées. */
    if (pgEnabled() && !req._pgTx) {
      req._pgTx = true;
      try {
        return await withTransaction(async () => {
          await lockRide(rideId);
          return handler(req, res);
        });
      } catch (e) {
        if (e && e.code === '23505') {
          return send(res, 409, { ok: false, error: 'Vous avez déjà une réservation sur ce trajet.', code: 'duplicate_booking' });
        }
        console.error('bookings: transaction impossible', e);
        return send(res, 500, { ok: false, error: 'Réservation impossible pour le moment.' });
      }
    }
    if (!(await requireDevice(req, res, passengerId, t))) return;
    if (rateLimited('book:' + passengerId, 10, 60 * 60 * 1000) ||
        rateLimited('book-ip:' + clientIp(req), 30, 60 * 60 * 1000)) {
      return send(res, 429, { ok: false, error: 'Trop de réservations. Réessayez plus tard.' });
    }
    const ride = await getJson('rides/' + rideId + '.json', t);
    if (!ride) return send(res, 404, { ok: false, error: 'Trajet introuvable.' });
    if (ride.status !== 'active' || ride.date < todayISO()) {
      return send(res, 400, { ok: false, error: 'Ce trajet n’est plus disponible.' });
    }
    if (ride.driver_id === passengerId) {
      return send(res, 400, { ok: false, error: 'Vous ne pouvez pas réserver votre propre trajet.' });
    }
    if ((await blockedDriverKeys(passengerId, t)).includes(driverKey(ride.driver_id))) {
      return send(res, 403, { ok: false, error: 'Vous avez bloqué ce conducteur.', code: 'driver_blocked' });
    }
    const all = await listJson('bookings/', t);
    const sessionAccount = await accountFromSession(req, t);
    const myAccount = (sessionAccount && sessionAccount.id) ||
      (await accountIdForDevice(passengerId, t));
    const mine = all.filter((x) => x.status === 'confirmed' &&
      (x.passenger_id === passengerId ||
        (myAccount && x.account_id && x.account_id === myAccount)));
    if (mine.some((x) => x.ride_id === rideId)) {
      return send(res, 409, { ok: false, error: 'Vous avez déjà une réservation sur ce trajet.', code: 'duplicate_booking' });
    }
    if (mine.length >= MAX_ACTIVE_BOOKINGS) {
      return send(res, 429, { ok: false, error: 'Trop de réservations actives. Annulez-en une avant de réserver à nouveau.' });
    }
    const takenBefore = all
      .filter((x) => x.ride_id === rideId && x.status === 'confirmed')
      .reduce((sum, x) => sum + (x.seats || 0), 0);
    if (ride.seats - takenBefore < seats) {
      return send(res, 400, { ok: false, error: 'Plus assez de places sur ce trajet.' });
    }
    const id = newId();
    /* Code unique parmi les réservations confirmées de ce trajet. */
    const usedCodes = new Set(all
      .filter((x) => x.ride_id === rideId && x.status === 'confirmed')
      .map((x) => x.meeting_code));
    let meetingCode = newMeetingCode();
    while (usedCodes.has(meetingCode)) meetingCode = newMeetingCode();
    const booking = {
      id,
      created_at: new Date().toISOString(),
      ride_id: rideId,
      passenger_id: passengerId,
      account_id: myAccount || null,
      /* Passager vérifié : session valide + téléphone vérifié par OTP.
         Sans compte, la réservation reste possible (pilote). */
      passenger_verified: !!(sessionAccount && sessionAccount.phone_verified_at),
      passenger_name: passengerName,
      passenger_phone: passengerPhone,
      seats,
      /* Lot 3 : code de rendez-vous à montrer au conducteur au départ. */
      meeting_code: meetingCode,
      status: 'confirmed',
    };
    try {
      await putJson('bookings/' + id + '.json', booking, t);
      /* Contrôle après écriture : si des réservations simultanées ont
         dépassé la capacité, on annule la nôtre plutôt que de survendre.
         Limite honnête : sans transaction (Blob), une fenêtre de course
         très étroite subsiste ; la garantie complète viendra avec la
         vraie base de données (Lot 2). */
      const takenAfter = await confirmedSeats(rideId, t);
      if (takenAfter > ride.seats) {
        booking.status = 'cancelled';
        booking.cancelled_reason = 'capacity_exceeded';
        await putJson('bookings/' + id + '.json', booking, t);
        await syncSeatsLeft(ride, t);
        return send(res, 409, { ok: false, error: 'Ces places viennent d’être prises. Choisissez un autre trajet.', code: 'seats_taken' });
      }
      const seatsLeft = await syncSeatsLeft(ride, t);
      return send(res, 200, {
        ok: true,
        booking: publicBooking(booking, { owner: true }),
        seats_left: seatsLeft,
        driver_phone: ride.phone,
      });
    } catch (e) {
      console.error('bookings: réservation impossible', e);
      return send(res, 500, { ok: false, error: 'Réservation impossible pour le moment.' });
    }
  }

  if (req.method === 'DELETE') {
    const q = req.query || {};
    const id = typeof q.id === 'string' ? q.id : '';
    if (!/^[A-Za-z0-9-]+$/.test(id)) {
      return send(res, 400, { ok: false, error: 'Identifiant invalide.' });
    }
    /* Postgres : annulation en transaction (verrou réservation puis
       trajet) — idempotence garantie même en annulations simultanées. */
    if (pgEnabled() && !req._pgTx) {
      req._pgTx = true;
      try {
        return await withTransaction(async () => {
          const locked = await lockBooking(id);
          if (locked && locked.ride_id) await lockRide(locked.ride_id);
          return handler(req, res);
        });
      } catch (e) {
        console.error('bookings: transaction annulation impossible', e);
        return send(res, 500, { ok: false, error: 'Annulation impossible pour le moment.' });
      }
    }
    const booking = await getJson('bookings/' + id + '.json', t);
    if (!booking) return send(res, 404, { ok: false, error: 'Réservation introuvable.' });
    const b = readBody(req);
    const passengerId = clean(b.passenger_id, MAX.id);
    const isAdmin = adminOk(req);
    if (!isAdmin) {
      if (!passengerId) {
        return send(res, 403, { ok: false, error: 'Seul le passager peut annuler cette réservation.' });
      }
      if (!(await requireDevice(req, res, passengerId, t))) return;
      const myAccount = await accountIdForDevice(passengerId, t);
      const owns = passengerId === booking.passenger_id ||
        (myAccount && booking.account_id && booking.account_id === myAccount);
      if (!owns) {
        return send(res, 403, { ok: false, error: 'Seul le passager peut annuler cette réservation.' });
      }
    }
    if (booking.status === 'cancelled') {
      return send(res, 200, { ok: true, already: true });
    }
    try {
      booking.status = 'cancelled';
      await putJson('bookings/' + id + '.json', booking, t);
      const ride = await getJson('rides/' + booking.ride_id + '.json', t);
      if (ride && ride.status === 'active') {
        await syncSeatsLeft(ride, t);
      }
      if (isAdmin) await logAdmin('booking_cancelled', { booking_id: id, ride_id: booking.ride_id }, t);
      return send(res, 200, { ok: true });
    } catch (e) {
      console.error('bookings: annulation impossible', e);
      return send(res, 500, { ok: false, error: 'Annulation impossible pour le moment.' });
    }
  }

  res.setHeader('Allow', 'GET, POST, DELETE, OPTIONS');
  return send(res, 405, { ok: false, error: 'Méthode non autorisée.' });
}
