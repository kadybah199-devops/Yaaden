// Yaaden — Lot 4 : centre de notifications + Web Push (VAPID, gratuit)
// + messages système des fils de réservation.
//
// Chaque événement crée d'abord une notification dans l'application
// (notifications/<id>.json, lue via GET /api/notifications), puis tente
// un envoi Web Push vers les abonnements de l'appareil/du compte
// (push-subs/<empreinte endpoint>.json). L'envoi push ne bloque jamais
// l'action métier : toute erreur est absorbée et comptée.
//
// Clés VAPID : variables d'environnement Vercel uniquement.
//   VAPID_PUBLIC_KEY  (exposable au client, servie par /api/notifications?config=1)
//   VAPID_PRIVATE_KEY (serveur uniquement, jamais renvoyée)
//   VAPID_SUBJECT     (mailto: ou https:, défaut https://yaaden.vercel.app)
// Sans ces variables, le centre de notifications fonctionne et le push
// est simplement « non configuré » (dégradé propre, aucun plantage).
//
// Stockage : mêmes objets JSON en Postgres (tables notifications /
// push_subscriptions / messages, voir _pg.js) ou en Blob (retour arrière).
import { getJson, putJson, delBlob, listJson, newId, clean,
  accountIdForDevice, hashSecret } from './_lib.js';
import { inTransaction, deferAfterCommit } from './_pg.js';

export function vapidPublicKey() {
  return process.env.VAPID_PUBLIC_KEY || null;
}

export function pushConfigured() {
  return !!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
}

/* Empreinte stable d'un endpoint d'abonnement (nom de fichier). */
export function subscriptionId(endpoint) {
  return hashSecret(String(endpoint));
}

/* Abonnements push d'un appareil et/ou de son compte lié. */
export async function subscriptionsFor(deviceId, accountId, t) {
  const all = await listJson('push-subs/', t);
  return all.filter((s) => s && s.endpoint &&
    (s.device_id === deviceId ||
      (accountId && s.account_id && s.account_id === accountId)));
}

/* Envoie un push à tous les abonnements d'un destinataire.
   Renvoie { sent, failed, removed, skipped } — ne lève jamais.
   Un abonnement expiré/révoqué (404/410 du service push) est supprimé. */
export async function sendPush(deviceId, accountId, payload, t) {
  const stats = { sent: 0, failed: 0, removed: 0, skipped: null };
  if (!pushConfigured()) { stats.skipped = 'not_configured'; return stats; }
  let subs;
  try {
    subs = await subscriptionsFor(deviceId, accountId, t);
  } catch (e) { stats.skipped = 'lookup_failed'; return stats; }
  if (!subs.length) { stats.skipped = 'no_subscription'; return stats; }
  let webpush;
  try {
    webpush = await import('web-push'); /* ESM, exports nommés (v4) */
    webpush.setVapidDetails(
      process.env.VAPID_SUBJECT || 'https://yaaden.vercel.app',
      process.env.VAPID_PUBLIC_KEY,
      process.env.VAPID_PRIVATE_KEY);
  } catch (e) {
    console.error('push: librairie web-push indisponible', e && e.message);
    stats.skipped = 'library_unavailable';
    return stats;
  }
  const body = JSON.stringify(payload);
  for (const sub of subs) {
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: sub.keys }, body,
        { TTL: 24 * 60 * 60, urgency: 'high' });
      stats.sent += 1;
    } catch (e) {
      const status = e && e.statusCode;
      if (status === 404 || status === 410) {
        /* Abonnement expiré ou révoqué côté navigateur : nettoyage. */
        await delBlob('push-subs/' + subscriptionId(sub.endpoint) + '.json', t)
          .catch(() => {});
        stats.removed += 1;
      } else {
        stats.failed += 1;
        console.error('push: envoi refusé', status || (e && e.message));
      }
    }
  }
  return stats;
}

/* Crée une notification pour un appareil (et son compte lié) puis tente
   le push. opts : { type, title, body, url, ride_id, booking_id,
   dedupe_key } — avec dedupe_key, une seule notification par clé et par
   destinataire (ex. document expirant : pas de doublon à chaque lecture).
   Renvoie { notification, push } ou { deduped: true }. Ne lève jamais :
   une notification ratée ne doit pas faire échouer une réservation. */
export async function notifyDevice(deviceId, opts, t) {
  /* Dans une transaction Postgres (réservation) : différer après COMMIT. */
  if (inTransaction()) {
    deferAfterCommit(() => notifyDevice(deviceId, opts, t));
    return { deferred: true };
  }
  try {
    if (!deviceId || !opts || !opts.title) return { skipped: 'no_recipient' };
    const accountId = await accountIdForDevice(deviceId, t).catch(() => null);
    if (opts.dedupe_key) {
      const all = await listJson('notifications/', t);
      const exists = all.some((n) => n && n.dedupe_key === opts.dedupe_key &&
        (n.device_id === deviceId ||
          (accountId && n.account_id && n.account_id === accountId)));
      if (exists) return { deduped: true };
    }
    const id = newId();
    const notification = {
      id,
      created_at: new Date().toISOString(),
      device_id: deviceId,
      account_id: accountId || null,
      type: clean(opts.type, 40) || 'info',
      title: clean(opts.title, 120),
      body: clean(opts.body, 300),
      url: typeof opts.url === 'string' && opts.url.startsWith('/')
        ? opts.url.slice(0, 200) : '/',
      ride_id: opts.ride_id || null,
      booking_id: opts.booking_id || null,
      dedupe_key: opts.dedupe_key || null,
      read_at: null,
    };
    await putJson('notifications/' + id + '.json', notification, t);
    const push = await sendPush(deviceId, accountId, {
      title: notification.title,
      body: notification.body,
      url: notification.url,
      type: notification.type,
      booking_id: notification.booking_id,
      ride_id: notification.ride_id,
    }, t);
    return { notification, push };
  } catch (e) {
    console.error('notify: échec', e && e.message);
    return { skipped: 'error' };
  }
}

/* Message système dans le fil d'une réservation (confirmation, annulation,
   paiement…). Ne contient jamais de numéro de téléphone.
   Un fichier par message : messages/<booking_id>/<id>.json. */
export async function addSystemMessage(booking, text, t) {
  if (inTransaction()) {
    deferAfterCommit(() => addSystemMessage(booking, text, t));
    return null;
  }
  try {
    if (!booking || !booking.id || !text) return null;
    const id = newId();
    const msg = {
      id,
      booking_id: booking.id,
      ride_id: booking.ride_id || null,
      created_at: new Date().toISOString(),
      sender_role: 'system',
      sender_name: 'Yaaden',
      text: clean(text, 500),
    };
    await putJson('messages/' + booking.id + '/' + id + '.json', msg, t);
    return msg;
  } catch (e) {
    console.error('messages: message système impossible', e && e.message);
    return null;
  }
}

/* Libellé court d'un trajet pour les notifications (sans téléphone). */
export function rideLabel(ride) {
  if (!ride) return 'votre trajet';
  return ride.from + ' → ' + ride.to + ' le ' + ride.date + ' à ' + ride.time;
}
