// Yaaden — jeton secret d'appareil (Lot 1 sécurité).
// POST /api/devices {device_id} : lie un secret généré par le serveur à
//   l'appareil et le renvoie une seule fois. Si un secret existe déjà pour
//   cet appareil, répond 409 (l'appareil doit présenter son secret, ou
//   l'admin réinitialise). C'est aussi la migration douce des appareils
//   existants : premier lancement v7.4 = réclamation, statut conservé.
// DELETE /api/devices?device_id=<id> (code admin) : réinitialise le secret
//   (appareil perdu, stockage effacé, suspicion d'usurpation). L'appareil
//   pourra alors réclamer un nouveau secret au prochain lancement.
import { send, handleOptions, requireToken, requireAdminRole, clean, readBody,
  rejectOversized, validId, getJson, putJson, delBlob,
  hashSecret, newSecret, rateLimited, clientIp, logAdmin } from './_lib.js';

export default async function handler(req, res) {
  if (handleOptions(req, res)) return;
  if (rejectOversized(req, res)) return;
  const t = requireToken(res);
  if (!t) return;

  if (req.method === 'POST') {
    if (rateLimited('devices-ip:' + clientIp(req), 30, 60 * 60 * 1000)) {
      return send(res, 429, { ok: false, error: 'Trop de demandes. Réessayez plus tard.' });
    }
    const b = readBody(req);
    const deviceId = clean(b.device_id, 60);
    if (!validId(deviceId)) {
      return send(res, 400, { ok: false, error: 'Identifiant d’appareil invalide.' });
    }
    try {
      const existing = await getJson('devices/' + deviceId + '.json', t);
      if (existing && existing.secret_hash) {
        return send(res, 409, { ok: false, error: 'Cet appareil a déjà un jeton secret.', code: 'device_claimed' });
      }
      const secret = newSecret();
      await putJson('devices/' + deviceId + '.json', {
        device_id: deviceId,
        secret_hash: hashSecret(secret),
        created_at: new Date().toISOString(),
      }, t);
      return send(res, 200, { ok: true, secret });
    } catch (e) {
      console.error('devices: réclamation impossible', e);
      return send(res, 500, { ok: false, error: 'Enregistrement impossible pour le moment.' });
    }
  }

  if (req.method === 'DELETE') {
    const actor = await requireAdminRole(req, res, t, ['super_admin', 'moderator']);
    if (!actor) return;
    const q = req.query || {};
    const deviceId = clean(q.device_id, 60);
    if (!validId(deviceId)) {
      return send(res, 400, { ok: false, error: 'Identifiant d’appareil invalide.' });
    }
    try {
      await delBlob('devices/' + deviceId + '.json', t);
      await logAdmin('device_secret_reset', { device_id: deviceId }, t, actor);
      return send(res, 200, { ok: true });
    } catch (e) {
      console.error('devices: réinitialisation impossible', e);
      return send(res, 500, { ok: false, error: 'Réinitialisation impossible.' });
    }
  }

  res.setHeader('Allow', 'POST, DELETE, OPTIONS');
  return send(res, 405, { ok: false, error: 'Méthode non autorisée.' });
}
