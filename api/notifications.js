// Yaaden — Lot 4 : centre de notifications + abonnements Web Push.
// GET  /api/notifications?config=1 : { push_configured, vapid_public_key }
//   (la clé publique VAPID est faite pour être exposée au navigateur).
// GET  /api/notifications?device_id=<id> (jeton secret) : notifications de
//   l'appareil/du compte lié, récentes d'abord, + unread_count. Cette
//   lecture déclenche aussi l'alerte « document expirant sous 30 jours »
//   pour les conducteurs (une seule fois par document et par date, grâce
//   à dedupe_key — pas de tâche planifiée nécessaire).
// POST /api/notifications?action=subscribe   {device_id, subscription}
//   Abonnement uniquement sur action explicite de l'utilisateur (le
//   navigateur demande d'abord la permission). Endpoint validé : HTTPS,
//   pas d'adresse locale/privée (anti-SSRF), clés p256dh/auth plausibles.
// POST /api/notifications?action=unsubscribe {device_id, endpoint}
// POST /api/notifications?action=mark_read   {device_id, id?} (sans id :
//   tout marquer comme lu)
import { send, handleOptions, requireToken, clean, readBody,
  rejectOversized, validId, getJson, putJson, delBlob, listJson,
  requireDevice, rateLimited, clientIp, accountIdForDevice,
  verificationForDevice, documentExpiryInfo } from './_lib.js';
import { vapidPublicKey, pushConfigured, subscriptionId,
  notifyDevice } from './_notify.js';

const DOC_LABELS = {
  license: 'permis de conduire',
  registration: 'carte grise',
  insurance: 'assurance',
};

/* Endpoint push acceptable : HTTPS public uniquement. Les services push
   réels (FCM, Mozilla, Apple, WNS) sont en HTTPS sur des noms publics.
   YAADEN_PUSH_TEST_LOCAL=1 : réservé aux tests locaux (endpoint factice
   https://127.0.0.1), jamais posé en production. */
export function validPushEndpoint(value) {
  if (typeof value !== 'string' || value.length > 1000) return false;
  let url;
  try { url = new URL(value); } catch (e) { return false; }
  if (url.protocol !== 'https:') return false;
  if (url.username || url.password) return false;
  if (process.env.YAADEN_PUSH_TEST_LOCAL === '1') return true;
  if (url.port && url.port !== '443') return false;
  const host = url.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') ||
      host.endsWith('.internal')) return false;
  /* Littéraux IP refusés : les services push utilisent des noms publics,
     et cela ferme la porte aux adresses privées (10.*, 192.168.*, …). */
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return false;
  if (host.includes(':')) return false; /* IPv6 littéral */
  return host.includes('.');
}

function validSubscriptionKeys(keys) {
  if (!keys || typeof keys !== 'object') return false;
  const b64 = /^[A-Za-z0-9_-]+={0,2}$/;
  /* p256dh : point EC non compressé 65 octets ≈ 87 caractères base64url.
     auth : secret 16 octets ≈ 22 caractères. Marges tolérées. */
  return typeof keys.p256dh === 'string' && b64.test(keys.p256dh) &&
    keys.p256dh.length >= 80 && keys.p256dh.length <= 120 &&
    typeof keys.auth === 'string' && b64.test(keys.auth) &&
    keys.auth.length >= 16 && keys.auth.length <= 40;
}

/* Notifications visibles par cet appareil (les siennes + celles de son
   compte lié, ex. reçues sur un autre téléphone). */
async function myNotifications(deviceId, t) {
  const accountId = await accountIdForDevice(deviceId, t);
  const all = await listJson('notifications/', t);
  return all
    .filter((n) => n && (n.device_id === deviceId ||
      (accountId && n.account_id && n.account_id === accountId)))
    .sort((a, b) => String(b.created_at || '')
      .localeCompare(String(a.created_at || '')));
}

function publicNotification(n) {
  return {
    id: n.id,
    created_at: n.created_at,
    type: n.type || 'info',
    title: n.title,
    body: n.body || '',
    url: n.url || '/',
    ride_id: n.ride_id || null,
    booking_id: n.booking_id || null,
    read_at: n.read_at || null,
  };
}

/* Alerte document expirant sous 30 jours (conducteur) : créée à la
   lecture du centre, dédupliquée par document + date d'expiration. */
async function checkDocumentExpiry(deviceId, t) {
  try {
    const verif = await verificationForDevice(deviceId, t);
    if (!verif) return;
    const info = documentExpiryInfo(verif);
    for (const soon of info.expiring_soon) {
      const label = DOC_LABELS[soon.document] || soon.document;
      await notifyDevice(deviceId, {
        type: 'document_expiring',
        title: 'Document bientôt expiré',
        body: 'Votre ' + label + ' expire le ' + soon.expiry +
          ' (dans ' + soon.days + ' jour' + (soon.days > 1 ? 's' : '') +
          '). Renouvelez-le puis mettez à jour votre vérification (Profil) ' +
          'pour continuer à publier.',
        url: '/',
        dedupe_key: 'doc-expiry:' + soon.document + ':' + soon.expiry,
      }, t);
    }
  } catch (e) { /* l'alerte ne bloque jamais la lecture du centre */ }
}

export default async function handler(req, res) {
  if (handleOptions(req, res)) return;
  if (rejectOversized(req, res)) return;
  const t = requireToken(res);
  if (!t) return;
  const q = req.query || {};
  const action = clean(q.action, 20);

  if (req.method === 'GET' && q.config === '1') {
    return send(res, 200, {
      ok: true,
      push_configured: pushConfigured(),
      vapid_public_key: vapidPublicKey(),
    });
  }

  if (req.method === 'GET') {
    const deviceId = clean(q.device_id, 60);
    if (!validId(deviceId)) {
      return send(res, 400, { ok: false, error: 'Indiquez device_id.' });
    }
    if (!(await requireDevice(req, res, deviceId, t))) return;
    try {
      await checkDocumentExpiry(deviceId, t);
      const mine = await myNotifications(deviceId, t);
      const list = mine.slice(0, 100).map(publicNotification);
      return send(res, 200, {
        ok: true,
        notifications: list,
        unread_count: mine.filter((n) => !n.read_at).length,
        push_configured: pushConfigured(),
      });
    } catch (e) {
      console.error('notifications: lecture impossible', e);
      return send(res, 500, { ok: false, error: 'Lecture impossible pour le moment.' });
    }
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST, OPTIONS');
    return send(res, 405, { ok: false, error: 'Méthode non autorisée.' });
  }

  const b = readBody(req);
  const deviceId = clean(b.device_id, 60);
  if (!validId(deviceId)) {
    return send(res, 400, { ok: false, error: 'Appareil invalide.' });
  }
  if (!(await requireDevice(req, res, deviceId, t))) return;
  if (rateLimited('notif:' + deviceId, 60, 60 * 60 * 1000) ||
      rateLimited('notif-ip:' + clientIp(req), 120, 60 * 60 * 1000)) {
    return send(res, 429, { ok: false, error: 'Trop de demandes. Réessayez plus tard.' });
  }

  try {
    if (action === 'subscribe') {
      const sub = b.subscription;
      if (!sub || !validPushEndpoint(sub.endpoint) ||
          !validSubscriptionKeys(sub.keys)) {
        return send(res, 400, {
          ok: false,
          error: 'Abonnement push invalide.',
          code: 'bad_subscription',
        });
      }
      const id = subscriptionId(sub.endpoint);
      const existing = await getJson('push-subs/' + id + '.json', t);
      /* Un endpoint déjà lié à un autre appareil ne peut pas être volé :
         seul le même appareil (ou le même compte) peut le ré-enregistrer. */
      const accountId = await accountIdForDevice(deviceId, t);
      if (existing && existing.device_id !== deviceId &&
          !(accountId && existing.account_id === accountId)) {
        return send(res, 403, {
          ok: false,
          error: 'Cet abonnement appartient à un autre appareil.',
          code: 'subscription_owned',
        });
      }
      await putJson('push-subs/' + id + '.json', {
        id,
        device_id: deviceId,
        account_id: accountId || null,
        endpoint: sub.endpoint,
        keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth },
        created_at: existing ? existing.created_at : new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }, t);
      return send(res, 200, { ok: true, subscribed: true,
        push_configured: pushConfigured() });
    }

    if (action === 'unsubscribe') {
      const endpoint = typeof b.endpoint === 'string' ? b.endpoint : '';
      if (!endpoint) {
        return send(res, 400, { ok: false, error: 'Endpoint manquant.' });
      }
      const id = subscriptionId(endpoint);
      const existing = await getJson('push-subs/' + id + '.json', t);
      if (existing) {
        const accountId = await accountIdForDevice(deviceId, t);
        if (existing.device_id !== deviceId &&
            !(accountId && existing.account_id === accountId)) {
          return send(res, 403, {
            ok: false,
            error: 'Cet abonnement appartient à un autre appareil.',
          });
        }
        await delBlob('push-subs/' + id + '.json', t);
      }
      /* Idempotent : désabonner un endpoint inconnu réussit aussi. */
      return send(res, 200, { ok: true, subscribed: false });
    }

    if (action === 'mark_read') {
      const id = clean(b.id, 60);
      const mine = await myNotifications(deviceId, t);
      const now = new Date().toISOString();
      let marked = 0;
      for (const n of mine) {
        if (n.read_at) continue;
        if (id && n.id !== id) continue;
        n.read_at = now;
        const toSave = Object.assign({}, n);
        delete toSave._pathname;
        await putJson('notifications/' + n.id + '.json', toSave, t);
        marked += 1;
        if (id) break;
      }
      if (id && marked === 0 &&
          !mine.some((n) => n.id === id)) {
        return send(res, 404, { ok: false, error: 'Notification introuvable.' });
      }
      const unread = mine.filter((n) => !n.read_at).length;
      return send(res, 200, { ok: true, marked, unread_count: unread });
    }

    return send(res, 400, { ok: false, error: 'Action inconnue.' });
  } catch (e) {
    console.error('notifications: action impossible', e);
    return send(res, 500, { ok: false, error: 'Action impossible pour le moment.' });
  }
}
