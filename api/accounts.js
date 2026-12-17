// Yaaden — comptes téléphone + OTP (Lot 2).
// POST /api/accounts?action=request-otp {phone} : envoie un code à
//   6 chiffres par SMS (empreinte seule stockée, expiration 10 min,
//   compteur d'essais, limitation stricte par téléphone et IP).
// POST /api/accounts?action=verify-otp {phone, code, device_id, name?} :
//   vérifie le code, crée/retrouve le compte, lie l'appareil courant
//   (jeton secret d'appareil exigé si device_id fourni) et renvoie une
//   session (jeton aléatoire, empreinte stockée, 90 jours).
// GET /api/accounts (x-session-token) : profil du compte.
// POST /api/accounts?action=logout (x-session-token) : ferme la session.
//
// Fournisseur SMS : OTP_PROVIDER=messente|twilio|africastalking + clés en
// variables d'environnement (jamais en dur). Sans fournisseur :
//   - OTP_TEST_MODE=1 : mode test explicite — le code est journalisé
//     côté serveur et renvoyé dans test_code (à ne JAMAIS activer en
//     production publique) ;
//   - sinon : 503 « Vérification par SMS bientôt disponible », aucun
//     code stocké, aucun compte vérifié créé.
import { send, handleOptions, requireToken, clean, readBody, rejectOversized,
  validId, getJson, putJson, delBlob, rateLimited, clientIp,
  normalizePhone, phoneHash, newOtpCode, hashSecret, newSecret,
  requireDevice, linkDeviceToAccount, sessionTokenFromReq,
  accountFromSession } from './_lib.js';
import { timingSafeEqual, createHash } from 'node:crypto';

const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;
const SESSION_TTL_MS = 90 * 24 * 60 * 60 * 1000;

/* ---------- Abstraction fournisseur SMS ---------- */
function otpProvider() {
  const p = String(process.env.OTP_PROVIDER || '').toLowerCase();
  if (p === 'messente') {
    return (process.env.MESSENTE_API_USERNAME && process.env.MESSENTE_API_PASSWORD)
      ? 'messente' : null;
  }
  if (p === 'twilio') {
    return (process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM)
      ? 'twilio' : null;
  }
  if (p === 'africastalking') {
    return (process.env.AT_USERNAME && process.env.AT_API_KEY) ? 'africastalking' : null;
  }
  return null;
}

/* Messente Omnichannel API : POST https://api.messente.com/v1/omnimessage
   en Basic Auth (username/password API), sender alphanumérique
   MESSENTE_SENDER_ID (défaut « Yaaden », à enregistrer chez Messente
   pour la Guinée avant tout envoi réel). Sans clés : fournisseur null,
   donc 503 propre, aucun envoi. */
async function sendViaMessente(phone, code) {
  const auth = Buffer.from(
    process.env.MESSENTE_API_USERNAME + ':' + process.env.MESSENTE_API_PASSWORD
  ).toString('base64');
  const res = await fetch('https://api.messente.com/v1/omnimessage', {
    method: 'POST',
    headers: { Authorization: 'Basic ' + auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      to: phone,
      messages: [{
        text: 'Yaaden : votre code de verification est ' + code + ' (valable 10 minutes).',
        sender: process.env.MESSENTE_SENDER_ID || 'Yaaden',
      }],
    }),
  });
  if (!res.ok) throw new Error('messente_http_' + res.status);
}

async function sendViaTwilio(phone, code) {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const auth = Buffer.from(sid + ':' + process.env.TWILIO_AUTH_TOKEN).toString('base64');
  const body = new URLSearchParams({
    To: phone,
    From: process.env.TWILIO_FROM,
    Body: 'Yaaden : votre code de vérification est ' + code + ' (valable 10 minutes).',
  });
  const res = await fetch('https://api.twilio.com/2010-04-01/Accounts/' + encodeURIComponent(sid) + '/Messages.json', {
    method: 'POST',
    headers: { Authorization: 'Basic ' + auth, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  if (!res.ok) throw new Error('twilio_http_' + res.status);
}

async function sendViaAfricasTalking(phone, code) {
  const body = new URLSearchParams({
    username: process.env.AT_USERNAME,
    to: phone,
    message: 'Yaaden : votre code de vérification est ' + code + ' (valable 10 minutes).',
  });
  if (process.env.AT_SENDER_ID) body.set('from', process.env.AT_SENDER_ID);
  const res = await fetch('https://api.africastalking.com/version1/messaging', {
    method: 'POST',
    headers: {
      apiKey: process.env.AT_API_KEY,
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: body.toString(),
  });
  if (!res.ok) throw new Error('africastalking_http_' + res.status);
}

/* Envoie le code. Renvoie 'sent' (fournisseur réel), 'test' (mode test)
   ou lève une erreur. Ne journalise jamais le code hors mode test. */
async function sendOtp(phone, code) {
  const provider = otpProvider();
  if (provider === 'messente') { await sendViaMessente(phone, code); return 'sent'; }
  if (provider === 'twilio') { await sendViaTwilio(phone, code); return 'sent'; }
  if (provider === 'africastalking') { await sendViaAfricasTalking(phone, code); return 'sent'; }
  if (process.env.OTP_TEST_MODE === '1') {
    console.log('[OTP TEST] code pour ' + phone + ' : ' + code);
    return 'test';
  }
  return null; /* aucun fournisseur, pas de mode test */
}

function publicAccount(a) {
  return {
    id: a.id,
    phone: a.phone,
    name: a.name || '',
    phone_verified_at: a.phone_verified_at || null,
    devices: Array.isArray(a.devices) ? a.devices.length : 0,
    created_at: a.created_at,
  };
}

export default async function handler(req, res) {
  if (handleOptions(req, res)) return;
  if (rejectOversized(req, res)) return;
  const t = requireToken(res);
  if (!t) return;
  const q = req.query || {};
  const action = clean(q.action, 20);

  /* ---------- GET : profil via session ---------- */
  if (req.method === 'GET') {
    const account = await accountFromSession(req, t);
    if (!account) {
      return send(res, 401, { ok: false, error: 'Session invalide ou expirée.', code: 'bad_session' });
    }
    return send(res, 200, { ok: true, account: publicAccount(account) });
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST, OPTIONS');
    return send(res, 405, { ok: false, error: 'Méthode non autorisée.' });
  }

  /* ---------- Déconnexion ---------- */
  if (action === 'logout') {
    const tok = sessionTokenFromReq(req);
    if (tok) await delBlob('sessions/' + hashSecret(tok) + '.json', t).catch(() => {});
    return send(res, 200, { ok: true });
  }

  const b = readBody(req);
  const phone = normalizePhone(typeof b.phone === 'string' ? b.phone : '');
  if (!phone) {
    return send(res, 400, { ok: false, error: 'Numéro de téléphone invalide.' });
  }
  const pHash = phoneHash(phone);

  /* ---------- Demande de code ---------- */
  if (action === 'request-otp') {
    if (rateLimited('otp-phone:' + pHash, 5, 60 * 60 * 1000) ||
        rateLimited('otp-ip:' + clientIp(req), 20, 60 * 60 * 1000)) {
      return send(res, 429, { ok: false, error: 'Trop de demandes de code. Réessayez plus tard.' });
    }
    /* Sans fournisseur ni mode test : on répond honnêtement 503 et on
       ne stocke aucun code (aucun compte vérifié ne peut naître). */
    if (!otpProvider() && process.env.OTP_TEST_MODE !== '1') {
      return send(res, 503, {
        ok: false,
        error: 'Vérification par SMS bientôt disponible',
        code: 'otp_unavailable',
      });
    }
    const code = newOtpCode();
    const record = {
      phone_hash: pHash,
      code_hash: hashSecret(code),
      attempts: 0,
      created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + OTP_TTL_MS).toISOString(),
    };
    try {
      await putJson('accounts/otp/' + pHash + '.json', record, t);
      const mode = await sendOtp(phone, code);
      if (!mode) { /* ne devrait pas arriver (contrôlé ci-dessus) */
        await delBlob('accounts/otp/' + pHash + '.json', t).catch(() => {});
        return send(res, 503, { ok: false, error: 'Vérification par SMS bientôt disponible', code: 'otp_unavailable' });
      }
      const out = { ok: true, sent: true, expires_in_seconds: OTP_TTL_MS / 1000 };
      if (mode === 'test') out.test_code = code; /* mode test uniquement */
      return send(res, 200, out);
    } catch (e) {
      console.error('accounts: envoi OTP impossible', e && e.message);
      await delBlob('accounts/otp/' + pHash + '.json', t).catch(() => {});
      return send(res, 502, { ok: false, error: 'Envoi du SMS impossible pour le moment. Réessayez.' });
    }
  }

  /* ---------- Vérification du code ---------- */
  if (action === 'verify-otp') {
    const code = clean(b.code, 10).replace(/\s/g, '');
    const deviceId = clean(b.device_id, 60);
    const name = clean(b.name, 80);
    if (!/^\d{6}$/.test(code)) {
      return send(res, 400, { ok: false, error: 'Code invalide (6 chiffres).' });
    }
    if (deviceId && !validId(deviceId)) {
      return send(res, 400, { ok: false, error: 'Identifiant d’appareil invalide.' });
    }
    if (rateLimited('otp-verify-phone:' + pHash, 20, 60 * 60 * 1000) ||
        rateLimited('otp-verify-ip:' + clientIp(req), 60, 60 * 60 * 1000)) {
      return send(res, 429, { ok: false, error: 'Trop de tentatives. Réessayez plus tard.' });
    }
    /* Lier un appareil exige son jeton secret : on ne rattache pas
       l'appareil de quelqu'un d'autre à ce compte. */
    if (deviceId && !(await requireDevice(req, res, deviceId, t))) return;

    const record = await getJson('accounts/otp/' + pHash + '.json', t);
    if (!record || !record.code_hash) {
      return send(res, 400, { ok: false, error: 'Aucun code en attente pour ce numéro. Demandez un nouveau code.', code: 'otp_none' });
    }
    if (record.expires_at < new Date().toISOString()) {
      await delBlob('accounts/otp/' + pHash + '.json', t).catch(() => {});
      return send(res, 400, { ok: false, error: 'Code expiré. Demandez un nouveau code.', code: 'otp_expired' });
    }
    if ((record.attempts || 0) >= OTP_MAX_ATTEMPTS) {
      await delBlob('accounts/otp/' + pHash + '.json', t).catch(() => {});
      return send(res, 429, { ok: false, error: 'Trop d’essais pour ce code. Demandez un nouveau code.', code: 'otp_attempts' });
    }
    const given = createHash('sha256').update(code).digest();
    const expected = Buffer.from(record.code_hash, 'hex');
    const match = given.length === expected.length && timingSafeEqual(given, expected);
    if (!match) {
      record.attempts = (record.attempts || 0) + 1;
      await putJson('accounts/otp/' + pHash + '.json', record, t).catch(() => {});
      return send(res, 400, {
        ok: false,
        error: 'Code incorrect.',
        code: 'otp_wrong',
        attempts_left: Math.max(0, OTP_MAX_ATTEMPTS - record.attempts),
      });
    }
    /* Code correct : il est consommé immédiatement. */
    await delBlob('accounts/otp/' + pHash + '.json', t).catch(() => {});

    try {
      /* Compte existant ? Index par empreinte de téléphone. */
      const index = await getJson('accounts/by-phone/' + pHash + '.json', t);
      let account = index && index.account_id
        ? await getJson('accounts/' + index.account_id + '.json', t) : null;
      const now = new Date().toISOString();
      if (!account || !account.id) {
        account = {
          id: 'acc-' + newSecret().slice(0, 24),
          phone,
          name: name || '',
          phone_verified_at: now,
          devices: [],
          created_at: now,
          updated_at: now,
        };
        await putJson('accounts/by-phone/' + pHash + '.json', { account_id: account.id }, t);
      } else {
        account.phone_verified_at = account.phone_verified_at || now;
        if (name && !account.name) account.name = name;
        account.updated_at = now;
      }
      if (deviceId) {
        if (!Array.isArray(account.devices)) account.devices = [];
        if (!account.devices.includes(deviceId)) account.devices.push(deviceId);
        await linkDeviceToAccount(deviceId, account.id, t);
        /* La vérification conducteur de cet appareil suit la personne. */
        const verif = await getJson('verifications/' + deviceId + '.json', t);
        if (verif && verif.account_id !== account.id) {
          verif.account_id = account.id;
          await putJson('verifications/' + deviceId + '.json', verif, t).catch(() => {});
        }
      }
      await putJson('accounts/' + account.id + '.json', account, t);

      const sessionToken = newSecret();
      await putJson('sessions/' + hashSecret(sessionToken) + '.json', {
        account_id: account.id,
        device_id: deviceId || null,
        created_at: now,
        expires_at: new Date(Date.now() + SESSION_TTL_MS).toISOString(),
      }, t);
      return send(res, 200, {
        ok: true,
        account: publicAccount(account),
        session_token: sessionToken,
        session_expires_in_days: 90,
      });
    } catch (e) {
      console.error('accounts: vérification impossible', e);
      return send(res, 500, { ok: false, error: 'Vérification impossible pour le moment.' });
    }
  }

  return send(res, 400, { ok: false, error: 'Action inconnue.' });
}
