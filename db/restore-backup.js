// Yaaden — restauration d'une sauvegarde JSON (export admin, Lot 5).
// Usage :
//   node db/restore-backup.js sauvegarde.json           (simulation)
//   DATA_BACKEND=postgres DATABASE_URL=... \
//     node db/restore-backup.js sauvegarde.json --apply  (écriture réelle)
//   BLOB_READ_WRITE_TOKEN=... \
//     node db/restore-backup.js sauvegarde.json --apply  (magasin Blob)
// La restauration réécrit les objets par identifiant (idempotent :
// relancer ne crée pas de doublons). Elle n'efface rien : les objets
// créés après la sauvegarde restent en place. À n'utiliser qu'après un
// incident, sauvegarde vérifiée, et jamais sans --apply explicite.
import { readFileSync } from 'node:fs';

const file = process.argv[2];
const apply = process.argv.includes('--apply');
if (!file) {
  console.error('Usage : node db/restore-backup.js <sauvegarde.json> [--apply]');
  process.exit(2);
}
const backup = JSON.parse(readFileSync(file, 'utf8'));
if (!backup || typeof backup !== 'object' || !backup.exported_at) {
  console.error('Fichier invalide : sauvegarde Yaaden attendue (exported_at).');
  process.exit(2);
}

const collections = [
  ['verifications', (v) => 'verifications/' + v.driver_id + '.json'],
  ['rides', (r) => 'rides/' + r.id + '.json'],
  ['bookings', (b) => 'bookings/' + b.id + '.json'],
  ['reports', (r) => 'reports/' + r.id + '.json'],
  ['ratings', (r) => 'ratings/' + r.booking_id + '.json'],
  ['audit', (a) => 'audit/' + a.id + '.json'],
  ['bans', (b) => 'bans/' + b.device_id + '.json'],
];

let total = 0;
for (const [name] of collections) {
  const items = Array.isArray(backup[name]) ? backup[name] : [];
  console.log(name + ' : ' + items.length + ' objet(s)');
  total += items.length;
}
console.log('settings : ' + (backup.settings ? 'oui' : 'non'));
console.log('Total : ' + total + ' objet(s), sauvegarde du ' + backup.exported_at);

if (!apply) {
  console.log('Simulation uniquement (aucune écriture). Relancez avec --apply pour restaurer.');
  process.exit(0);
}

const { putJson } = await import('../api/_lib.js');
const token = process.env.BLOB_READ_WRITE_TOKEN || 'postgres';
let written = 0;
for (const [name, pathOf] of collections) {
  for (const item of (Array.isArray(backup[name]) ? backup[name] : [])) {
    const clean = { ...item };
    delete clean._pathname;
    await putJson(pathOf(clean), clean, token);
    written += 1;
  }
}
if (backup.settings) {
  await putJson('settings/platform.json', backup.settings, token);
  written += 1;
}
console.log('Restauration terminée : ' + written + ' objet(s) écrit(s).');
