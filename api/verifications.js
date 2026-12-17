// Yaaden — vérification d'identité des conducteurs (Lot 2 : profil complet).
// GET /api/verifications?driver_id=<id> : statut public minimal (+ résumé
//   véhicule non sensible). Si l'appareil authentifié est le conducteur,
//   inclut aussi l'état des documents et les alertes d'expiration (30 j).
// GET /api/verifications (code admin) : toutes les demandes, documents
//   compris (numéro de permis visible admin uniquement, jamais public).
// POST /api/verifications : envoyer une demande. Champs optionnels Lot 2 :
//   license_number, license_expiry, vehicle_brand, vehicle_model,
//   vehicle_color, vehicle_seats, registration_expiry, insurance_expiry.
//   Tout changement de ces champs après vérification = re-revue.
// POST /api/verifications?action=decide (code admin) :
//   - ancien format {decision:'verified'|'rejected'} (identité) ;
//   - par document {documents:{identity|license|registration|insurance:
//     'approved'|'rejected'}} — statut global verified seulement si
//     l'identité est approuvée (anciens dossiers sans documents inclus).
// DELETE /api/verifications?driver_id=<id> (code admin) : supprimer.
import { send, handleOptions, requireToken, requireAdminRole, clean, readBody,
  rejectOversized, validPhone, validPlate, validId, validDateISO,
  getJson, putJson, delBlob, listJson,
  requireDevice, deviceHeaders, deviceSecretOk, rateLimited, clientIp,
  logAdmin, documentExpiryInfo, accountIdForDevice, verificationForDevice,
  maskPhone, insuranceStatus } from './_lib.js';

const MAX = { driver_id: 60, name: 80, phone: 30, plate: 20, note: 300 };
const DOCS = ['identity', 'license', 'registration', 'insurance'];

/* Lit et valide les champs optionnels Lot 2. Renvoie {fields} ou {error}. */
function readDriverFields(b) {
  const fields = {
    license_number: clean(b.license_number, 30),
    license_expiry: clean(b.license_expiry, 10),
    vehicle_brand: clean(b.vehicle_brand, 40),
    vehicle_model: clean(b.vehicle_model, 40),
    vehicle_color: clean(b.vehicle_color, 40),
    vehicle_seats: b.vehicle_seats === undefined || b.vehicle_seats === null || b.vehicle_seats === ''
      ? null : Number(b.vehicle_seats),
    registration_expiry: clean(b.registration_expiry, 10),
    insurance_expiry: clean(b.insurance_expiry, 10),
    insurance_company: clean(b.insurance_company, 80),
    insurance_policy_number: clean(b.insurance_policy_number, 40),
  };
  if (fields.license_number && !/^[A-Za-z0-9][A-Za-z0-9 -]{2,29}$/.test(fields.license_number)) {
    return { error: 'Numéro de permis invalide.' };
  }
  for (const f of ['license_expiry', 'registration_expiry', 'insurance_expiry']) {
    if (fields[f] && !validDateISO(fields[f])) {
      return { error: 'Date d’expiration invalide (permis, carte grise ou assurance).' };
    }
  }
  if (fields.insurance_policy_number &&
      !/^[A-Za-z0-9][A-Za-z0-9 /-]{2,39}$/.test(fields.insurance_policy_number)) {
    return { error: 'Numéro de police d’assurance invalide.' };
  }
  if (fields.vehicle_seats !== null &&
      (!Number.isInteger(fields.vehicle_seats) || fields.vehicle_seats < 1 || fields.vehicle_seats > 12)) {
    return { error: 'Nombre de places du véhicule invalide (1 à 12).' };
  }
  return { fields };
}

/* État initial des documents à la soumission. */
function initialDocuments(fields, plate) {
  return {
    identity: { status: 'pending' },
    license: { status: fields.license_number || fields.license_expiry ? 'pending' : 'missing', expiry: fields.license_expiry || null },
    registration: { status: plate || fields.registration_expiry ? 'pending' : 'missing', expiry: fields.registration_expiry || null },
    insurance: { status: fields.insurance_expiry ? 'pending' : 'missing', expiry: fields.insurance_expiry || null },
  };
}

/* Résumé public non sensible du véhicule (jamais permis ni documents). */
export function vehicleSummary(v) {
  if (!v) return null;
  const s = {
    brand: v.vehicle_brand || '',
    model: v.vehicle_model || '',
    color: v.vehicle_color || '',
    seats: v.vehicle_seats || null,
  };
  return (s.brand || s.model || s.color || s.seats) ? s : null;
}

export default async function handler(req, res) {
  if (handleOptions(req, res)) return;
  if (rejectOversized(req, res)) return;
  const t = requireToken(res);
  if (!t) return;

  if (req.method === 'GET') {
    const q = req.query || {};
    const driverId = clean(q.driver_id, MAX.driver_id);
    if (driverId) {
      if (!validId(driverId)) return send(res, 200, { ok: true, status: 'none' });
      const v = await verificationForDevice(driverId, t);
      if (!v) return send(res, 200, { ok: true, status: 'none' });
      const out = { ok: true, status: v.status, plate: v.plate || '', vehicle: vehicleSummary(v) };
      /* Détail documents + alertes : conducteur authentifié uniquement. */
      const { id, secret } = deviceHeaders(req);
      if (id === driverId && secret && (await deviceSecretOk(driverId, secret, t))) {
        const info = documentExpiryInfo(v);
        out.documents = v.documents || null;
      out.insurance = { status: insuranceStatus(v),
        company: v.insurance_company || '', expiry: v.insurance_expiry || '' };
        out.documents_expired = info.expired;
        out.documents_expiring_soon = info.expiring_soon;
      }
      return send(res, 200, out);
    }
    const actor = await requireAdminRole(req, res, t,
      ['super_admin', 'moderator', 'support']);
    if (!actor) return;
    try {
      const support = actor.role === 'support';
      const all = await listJson('verifications/', t);
      const order = { pending: 0, verified: 1, rejected: 2 };
      all.sort((a, b) => (order[a.status] ?? 3) - (order[b.status] ?? 3) ||
        String(b.submitted_at || '').localeCompare(String(a.submitted_at || '')));
      const items = all.map((v) => ({
        driver_id: v.driver_id,
        account_id: v.account_id || null,
        driver_name: v.driver_name,
        driver_phone: support ? maskPhone(v.driver_phone) : v.driver_phone,
        plate: v.plate || '',
        status: v.status,
        submitted_at: v.submitted_at,
        decided_at: v.decided_at || null,
        note: v.note || '',
        license_number: support ? '' : (v.license_number || ''),
        license_expiry: v.license_expiry || '',
        vehicle_brand: v.vehicle_brand || '',
        vehicle_model: v.vehicle_model || '',
        vehicle_color: v.vehicle_color || '',
        vehicle_seats: v.vehicle_seats || null,
        registration_expiry: v.registration_expiry || '',
        insurance_expiry: v.insurance_expiry || '',
        insurance_company: v.insurance_company || '',
        insurance_policy_number: support ? '' : (v.insurance_policy_number || ''),
        insurance_status: insuranceStatus(v),
        documents: v.documents || null,
        documents_expired: documentExpiryInfo(v).expired,
        documents_expiring_soon: documentExpiryInfo(v).expiring_soon,
      }));
      return send(res, 200, { ok: true, verifications: items });
    } catch (e) {
      console.error('verifications: lecture impossible', e);
      return send(res, 500, { ok: false, error: 'Lecture impossible pour le moment.' });
    }
  }

  if (req.method === 'POST') {
    const q = req.query || {};
    if (q.action === 'decide') {
      const actor = await requireAdminRole(req, res, t, ['super_admin', 'moderator']);
      if (!actor) return;
      const b = readBody(req);
      const driverId = clean(b.driver_id, MAX.driver_id);
      const decision = clean(b.decision, 10);
      const note = clean(b.note, MAX.note);
      const docDecisions = (b.documents && typeof b.documents === 'object') ? b.documents : null;
      if (!validId(driverId)) {
        return send(res, 400, { ok: false, error: 'Décision invalide.' });
      }
      if (docDecisions) {
        for (const [doc, val] of Object.entries(docDecisions)) {
          if (!DOCS.includes(doc) || !['approved', 'rejected'].includes(val)) {
            return send(res, 400, { ok: false, error: 'Décision par document invalide.' });
          }
        }
      } else if (!['verified', 'rejected'].includes(decision)) {
        return send(res, 400, { ok: false, error: 'Décision invalide.' });
      }
      const v = await getJson('verifications/' + driverId + '.json', t);
      if (!v) return send(res, 404, { ok: false, error: 'Demande introuvable.' });
      if (!v.documents) v.documents = initialDocuments(v, v.plate);
      if (docDecisions) {
        for (const [doc, val] of Object.entries(docDecisions)) {
          v.documents[doc] = Object.assign({}, v.documents[doc], {
            status: val,
            decided_at: new Date().toISOString(),
          });
        }
      } else {
        /* Ancien format : la décision porte sur l'identité. */
        v.documents.identity = Object.assign({}, v.documents.identity, {
          status: decision === 'verified' ? 'approved' : 'rejected',
          decided_at: new Date().toISOString(),
        });
      }
      /* Statut global : verified seulement si identité approuvée. */
      const identity = v.documents.identity && v.documents.identity.status;
      v.status = identity === 'approved' ? 'verified'
        : identity === 'rejected' ? 'rejected' : 'pending';
      if (note) v.note = note;
      v.decided_at = new Date().toISOString();
      try {
        await putJson('verifications/' + driverId + '.json', v, t);
        await logAdmin('verification_decided', {
          driver_id: driverId,
          decision: docDecisions ? 'documents' : decision,
          documents: docDecisions || undefined,
          status: v.status,
        }, t, actor);
        return send(res, 200, { ok: true, status: v.status, documents: v.documents });
      } catch (e) {
        console.error('verifications: décision impossible', e);
        return send(res, 500, { ok: false, error: 'Enregistrement impossible pour le moment.' });
      }
    }

    const b = readBody(req);
    const driverId = clean(b.driver_id, MAX.driver_id);
    const driverName = clean(b.driver_name, MAX.name);
    const driverPhone = clean(b.driver_phone, MAX.phone);
    const plate = clean(b.plate, MAX.plate);
    if (!validId(driverId) || !driverName || !validPhone(driverPhone) || !validPlate(plate)) {
      return send(res, 400, { ok: false, error: 'Champs obligatoires manquants ou invalides.' });
    }
    const parsed = readDriverFields(b);
    if (parsed.error) return send(res, 400, { ok: false, error: parsed.error });
    const fields = parsed.fields;
    if (!(await requireDevice(req, res, driverId, t))) return;
    if (rateLimited('verif:' + driverId, 10, 60 * 60 * 1000) ||
        rateLimited('verif-ip:' + clientIp(req), 30, 60 * 60 * 1000)) {
      return send(res, 429, { ok: false, error: 'Trop de demandes. Réessayez plus tard.' });
    }
    try {
      const accountId = await accountIdForDevice(driverId, t);
      const existing = await getJson('verifications/' + driverId + '.json', t);
      if (existing && existing.status === 'verified') {
        const norm = (x) => String(x || '').trim().toUpperCase().replace(/\s+/g, ' ');
        /* Un champ optionnel absent de la requête ne compte pas comme
           changement (anciens clients) ; présent et différent = re-revue. */
        const fieldChanged = (key) => {
          const provided = b[key] !== undefined && b[key] !== null && b[key] !== '';
          if (!provided) return false;
          return norm(existing[key]) !== norm(fields[key]);
        };
        const identityChanged = norm(existing.plate) !== norm(plate) ||
          norm(existing.driver_name) !== norm(driverName) ||
          norm(existing.driver_phone) !== norm(driverPhone);
        const docChanged = {
          license: fieldChanged('license_number') || fieldChanged('license_expiry'),
          registration: norm(existing.plate) !== norm(plate) || fieldChanged('registration_expiry') ||
            fieldChanged('vehicle_brand') || fieldChanged('vehicle_model') ||
            fieldChanged('vehicle_color') || fieldChanged('vehicle_seats'),
          insurance: fieldChanged('insurance_expiry') || fieldChanged('insurance_company') ||
            fieldChanged('insurance_policy_number'),
        };
        const changed = identityChanged || docChanged.license || docChanged.registration || docChanged.insurance;
        if (!changed) {
          if (accountId && existing.account_id !== accountId) {
            existing.account_id = accountId;
            await putJson('verifications/' + driverId + '.json', existing, t).catch(() => {});
          }
          const info = documentExpiryInfo(existing);
          return send(res, 200, {
            ok: true, status: 'verified',
            documents_expired: info.expired,
            documents_expiring_soon: info.expiring_soon,
          });
        }
        /* Re-revue obligatoire : tout changement après vérification
           (plaque, identité, permis, véhicule, documents) repasse en
           attente et bloque la publication jusqu'à nouvelle validation. */
        existing.driver_name = driverName;
        existing.driver_phone = driverPhone;
        existing.plate = plate;
        for (const k of Object.keys(fields)) {
          if (b[k] !== undefined && b[k] !== null && b[k] !== '') existing[k] = fields[k];
        }
        if (!existing.documents) existing.documents = initialDocuments(existing, plate);
        existing.documents.identity = { status: 'pending' };
        for (const doc of ['license', 'registration', 'insurance']) {
          if (docChanged[doc]) {
            existing.documents[doc] = {
              status: 'pending',
              expiry: existing[{ license: 'license_expiry', registration: 'registration_expiry', insurance: 'insurance_expiry' }[doc]] || null,
            };
          }
        }
        existing.status = 'pending';
        existing.submitted_at = new Date().toISOString();
        existing.decided_at = null;
        existing.note = 'Changement après vérification — re-revue requise.';
        if (accountId) existing.account_id = accountId;
        await putJson('verifications/' + driverId + '.json', existing, t);
        return send(res, 200, { ok: true, status: 'pending', code: 're_review' });
      }
      const v = Object.assign({
        driver_id: driverId,
        account_id: accountId || (existing && existing.account_id) || null,
        driver_name: driverName,
        driver_phone: driverPhone,
        plate,
        status: 'pending',
        submitted_at: new Date().toISOString(),
        decided_at: null,
        note: '',
        documents: initialDocuments(fields, plate),
      }, fields);
      await putJson('verifications/' + driverId + '.json', v, t);
      return send(res, 200, { ok: true, status: 'pending' });
    } catch (e) {
      console.error('verifications: envoi impossible', e);
      return send(res, 500, { ok: false, error: 'Envoi impossible pour le moment.' });
    }
  }

  if (req.method === 'DELETE') {
    const actor = await requireAdminRole(req, res, t, ['super_admin']);
    if (!actor) return;
    const q = req.query || {};
    const driverId = clean(q.driver_id, MAX.driver_id);
    if (!driverId || !/^[A-Za-z0-9_-]+$/.test(driverId)) {
      return send(res, 400, { ok: false, error: 'Identifiant invalide.' });
    }
    try {
      await delBlob('verifications/' + driverId + '.json', t);
      await logAdmin('verification_deleted', { driver_id: driverId }, t, actor);
      return send(res, 200, { ok: true });
    } catch (e) {
      console.error('verifications: suppression impossible', e);
      return send(res, 500, { ok: false, error: 'Suppression impossible.' });
    }
  }

  res.setHeader('Allow', 'GET, POST, DELETE, OPTIONS');
  return send(res, 405, { ok: false, error: 'Méthode non autorisée.' });
}
