// Yaaden — migration Blob → Postgres terminée le 16 décembre 2026.
// Endpoint temporaire retiré : il ne fait plus rien.
import { send, handleOptions } from './_lib.js';

export default async function handler(req, res) {
  if (handleOptions(req, res)) return;
  return send(res, 404, { ok: false, error: 'Introuvable.' });
}
