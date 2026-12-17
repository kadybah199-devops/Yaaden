/* Yaaden — covoiturage en Guinée. Un service Digifind.
   V8.0 (Phase 14, variante D) : corridors populaires, filtres de
   résultats, publication progressive, réservations groupées,
   notifications typées, états explicites. Backend partagé, comptes
   téléphone, avis/signalements, Lot 3
   (carte, suivi de trajet, code de rendez-vous, SOS) et Lot 4 —
   notifications (centre + Web Push), messagerie par réservation,
   paiement espèces déclaré, favoris, historique, CGU. Hors ligne,
   l'appli continue avec les données locales. */
'use strict';

/* ---------- Constantes ---------- */
const APP_VERSION = '8.1.0';
const CITIES = ['Conakry','Kindia','Mamou','Labé','Kankan','Nzérékoré','Boké','Faranah','Siguiri','Coyah','Dubréka'];
/* Communes et quartiers de Conakry pour les trajets en ville. */
const CONAKRY_PLACES = ['Kaloum','Dixinn','Ratoma','Matam','Matoto','Kipé','Taouyah','Lambanyi','Cosa','Hamdallaye','Bambéto','Kaporo','Enco 5','Sangoyah','Nongo','Sonfonia','Kagbélen','Madina','Bonfi','Coléah'];
const LS_TRIPS = 'yaaden_my_trips_v1';
const LS_BOOKINGS = 'yaaden_bookings_v1';
const LS_PROFILE = 'yaaden_profile_v1';
const LS_CHAT = 'yaaden_chat_v1';
const LS_CHAT_SEEN = 'yaaden_chat_seen_v1';
const LS_STATUS = 'yaaden_trip_status_v1';
const LS_VERIFY = 'yaaden_verification_v1';
const LS_DEVICE = 'yaaden_device_id_v1';
const LS_SESSION = 'yaaden_session_v1';   /* jeton de session compte (Lot 2) */
const LS_ACCOUNT = 'yaaden_account_v1';   /* profil compte vérifié */
const LS_BLOCKED = 'yaaden_blocked_v1';   /* clés conducteurs bloqués */
const LS_RATED = 'yaaden_rated_v1';       /* réservations déjà notées */
const LS_SECRET = 'yaaden_device_secret_v1';
const LS_SOS_CONTACT = 'yaaden_sos_contact_v1'; /* proche à appeler (SOS), local uniquement */
const LS_SHARE_LINKS = 'yaaden_share_links_v1'; /* liens de suivi créés, pour révocation */
const LS_MEETING_CODES = 'yaaden_meeting_codes_v1'; /* codes de rendez-vous reçus à la réservation */
/* Leaflet + tuiles OpenStreetMap : gratuits, sans clé API. Chargés paresseusement,
   uniquement quand une carte s'affiche (sobriété données). */
const LEAFLET_JS = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
const LEAFLET_CSS = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
const OSM_TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
/* API du backend partagé (adresse absolue : l'appli Android appelle le site). */
const API_BASE = 'https://yaaden.vercel.app/api';
/* WhatsApp d'assistance Yaaden (équipe Digifind à Conakry). */
const SUPPORT_WA = '224620685645';
const SUPPORT_WA_MSG = 'Bonjour, j\u2019ai besoin d\u2019aide sur Yaaden.';
const AVATAR_COLORS = ['#14532D','#0B2A4A','#B44A1F','#0A7C5C','#8A5A00','#7A3B12','#1E5B3A','#5B4A2F']; /* palette D, blanc AA */
/* Coordonnées approximatives des lieux de départ — pour « Près de moi ». */
const PLACE_COORDS = {
  'Conakry':[9.51,-13.71], 'Kindia':[10.06,-12.85], 'Mamou':[10.38,-12.09],
  'Labé':[11.32,-12.28], 'Kankan':[10.38,-9.31], 'Nzérékoré':[7.75,-8.82],
  'Boké':[10.94,-14.30], 'Faranah':[10.04,-13.57], 'Siguiri':[9.51,-9.17],
  'Coyah':[9.71,-13.38], 'Dubréka':[9.79,-13.52],
  'Kaloum':[9.51,-13.71], 'Dixinn':[9.54,-13.68], 'Ratoma':[9.62,-13.62],
  'Matam':[9.55,-13.67], 'Matoto':[9.57,-13.64], 'Kipé':[9.59,-13.65],
  'Taouyah':[9.56,-13.66], 'Lambanyi':[9.62,-13.60], 'Cosa':[9.60,-13.63],
  'Hamdallaye':[9.59,-13.66], 'Bambéto':[9.60,-13.61], 'Kaporo':[9.61,-13.60],
  'Enco 5':[9.60,-13.60], 'Sangoyah':[9.58,-13.61], 'Nongo':[9.63,-13.60],
  'Sonfonia':[9.63,-13.58], 'Kagbélen':[9.65,-13.57], 'Madina':[9.56,-13.67],
  'Bonfi':[9.53,-13.68], 'Coléah':[9.53,-13.69]
};
/* Rayon « Près de moi » : 10 km en ville, 50 km entre villes (ville de départ). */
const GEO_RADIUS_KM = { ville: 10, inter: 50 };
/* Vérification des conducteurs de démo : pièce d'identité + permis contrôlés. */



const OPTION_LABELS = { clim:'Climatisation', bagages:'Bagages acceptés', musique:'Musique' };
const OPTION_ICONS = { clim:'i-snow', bagages:'i-bag', musique:'i-music' };

/* ---------- État ---------- */
let myTrips = loadJSON(LS_TRIPS, []);
let bookings = loadJSON(LS_BOOKINGS, []);
let profile = loadJSON(LS_PROFILE, null);
let passengers = 1;
let pubSeats = 3;
let searchType = 'ville'; /* 'ville' = en ville à Conakry (priorité), 'inter' = entre villes */
let pubType = 'ville';
let currentTab = 'bookings';
let currentDetailId = null;
let detailSeats = 1;
let lastSearch = null;
let tripStatus = loadJSON(LS_STATUS, {});
let verification = loadJSON(LS_VERIFY, null);
let userPos = null; /* {lat, lng} — position du téléphone, jamais enregistrée */
let geoMode = false;
let verifiedOnly = false;
/* ---------- Backend partagé ---------- */
let serverRides = [];      /* trajets réels du serveur (format API, non mappés) */
let myServerTrips = [];    /* mes trajets publiés sur le serveur */
let serverBookings = [];   /* mes réservations sur le serveur */
let serverVerification = null; /* {status, plate, documents_expiring_soon…} */
let account = loadJSON(LS_ACCOUNT, null); /* compte téléphone vérifié (Lot 2) */
let blockedKeys = loadJSON(LS_BLOCKED, []); /* conducteurs bloqués */
let ratedBookings = loadJSON(LS_RATED, []);
let serverOnline = false;
let refreshing = false;
/* Phase 14 : état explicite des résultats (chargement / prêt / hors
   ligne / erreur serveur), tri choisi et dernière liste chargée
   (les filtres s'appliquent côté client, sans nouvel appel réseau). */
let resultsLoadState = 'loading'; /* 'loading' | 'ready' | 'offline' | 'error' */
let resultsSort = 'pertinence';   /* 'pertinence' | 'prix' | 'heure' | 'places' */
let lastResultsBase = null;
let lastResultsTitle = '';

/* ---------- Utilitaires ---------- */
function loadJSON(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key)); return v === null || v === undefined ? fallback : v; }
  catch (e) { return fallback; }
}
function saveJSON(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {} }
function esc(s) {
  return String(s === undefined || s === null ? '' : s)
    .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
    .replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}
function fmtGNF(n) { return Number(n).toLocaleString('fr-FR') + ' GNF'; }
function pad(n) { return String(n).padStart(2, '0'); }
function dateFromOffset(day) {
  const d = new Date(); d.setDate(d.getDate() + day);
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}
function prettyDate(iso) {
  const d = new Date(iso + 'T12:00:00');
  const today = new Date(); today.setHours(12, 0, 0, 0);
  const diff = Math.round((d - today) / 86400000);
  const label = d.toLocaleDateString('fr-FR', { weekday:'long', day:'numeric', month:'long' });
  const cap = label.charAt(0).toUpperCase() + label.slice(1);
  if (diff === 0) return "Aujourd'hui · " + cap;
  if (diff === 1) return 'Demain · ' + cap;
  return cap;
}
function shortDate(iso) {
  const d = new Date(iso + 'T12:00:00');
  return d.toLocaleDateString('fr-FR', { weekday:'short', day:'numeric', month:'short' });
}
function initials(name) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map(function (w) { return w[0].toUpperCase(); }).join('');
}
function avatarColor(name) {
  let h = 0; for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 997;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}
function avatarHTML(name, cls) {
  return '<span class="avatar' + (cls ? ' ' + cls : '') + '" style="background:' + avatarColor(name) + '">' + esc(initials(name)) + '</span>';
}
/* Yaa en une phrase aux moments d'aide (mélange validé) : jamais
   envahissante, toujours une seule phrase actionnable. */
function yaaTipHTML(text) {
  return '<p class="yaa-tip"><svg class="yaa-tip-avatar" aria-hidden="true">' +
    '<use href="#yaa-avatar"/></svg><span><strong>Yaa :</strong> ' + text + '</span></p>';
}
function waLink(phone, text) {
  const num = String(phone).replace(/[^0-9]/g, '');
  const full = num.startsWith('224') ? num : '224' + num.replace(/^0/, '');
  return 'https://wa.me/' + full + '?text=' + encodeURIComponent(text);
}
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(t._timer);
  t._timer = setTimeout(function () { t.hidden = true; }, 3200);
}

/* ---------- Backend : identifiant, appels API, synchronisation ---------- */
/* Identifiant stable de ce téléphone (sans compte) : il identifie le
   conducteur et le passager côté serveur. */
function deviceId() {
  let id = null;
  try { id = localStorage.getItem(LS_DEVICE); } catch (e) {}
  if (!id) {
    id = 'dev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
    try { localStorage.setItem(LS_DEVICE, id); } catch (e) {}
  }
  return id;
}
/* Jeton secret de cet appareil (Lot 1 sécurité) : généré par le serveur,
   conservé sur le téléphone, exigé pour publier, réserver, annuler et
   signaler l'arrivée. Connaître le seul identifiant d'un autre utilisateur
   ne permet plus d'agir à sa place. */
function deviceSecret() {
  try { return localStorage.getItem(LS_SECRET); } catch (e) { return null; }
}
let ensuringDevice = null;
async function ensureDevice() {
  if (deviceSecret()) return true;
  if (ensuringDevice) return ensuringDevice;
  ensuringDevice = (async function () {
    try {
      const res = await apiFetch('/devices', { method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ device_id: deviceId() }) });
      if (res.data && res.data.ok && res.data.secret) {
        try { localStorage.setItem(LS_SECRET, res.data.secret); } catch (e) {}
        return true;
      }
      if (res.status === 409) {
        /* Un jeton existe déjà pour cet identifiant mais ce téléphone ne le
           possède pas (stockage effacé ou usurpation) : on repart sur une
           identité d'appareil neuve. Le statut vérifié éventuel devra être
           redemandé ; l'équipe peut aussi réinitialiser le jeton. */
        const id = 'dev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
        try { localStorage.setItem(LS_DEVICE, id); } catch (e) {}
        verification = null; serverVerification = null;
        saveJSON(LS_VERIFY, null);
        const res2 = await apiFetch('/devices', { method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ device_id: id }) });
        if (res2.data && res2.data.ok && res2.data.secret) {
          try { localStorage.setItem(LS_SECRET, res2.data.secret); } catch (e) {}
          return true;
        }
      }
    } catch (e) { /* hors ligne : nouvel essai au prochain rafraîchissement */ }
    return false;
  })();
  const ok = await ensuringDevice;
  ensuringDevice = null;
  return ok;
}
/* Appel API avec délai (9 s) ; renvoie {status, data} ou lève une erreur.
   Les en-têtes d'appareil authentifient les actions sensibles. */
async function apiFetch(path, opts) {
  if (typeof fetch !== 'function') throw new Error('fetch indisponible');
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 9000) : null;
  const o = Object.assign({}, opts || {});
  o.headers = Object.assign({}, o.headers || {}, { 'x-device-id': deviceId() });
  const secret = deviceSecret();
  if (secret) o.headers['x-device-secret'] = secret;
  try {
    const session = localStorage.getItem(LS_SESSION);
    if (session) o.headers['x-session-token'] = session;
  } catch (e) {}
  try {
    const res = await fetch(API_BASE + path, Object.assign(o, ctrl ? { signal: ctrl.signal } : {}));
    let data = {};
    try { data = await res.json(); } catch (e) { data = {}; }
    return { status: res.status, data: data };
  } finally { if (timer) clearTimeout(timer); }
}
/* Convertit un trajet du serveur au format attendu par l'interface. */
function mapServerRide(r) {
  return {
    id: 'srv-' + r.id, serverId: r.id, server: true,
    type: r.type, from: r.from, to: r.to, date: r.date, time: r.time,
    price: r.price, seats: r.seats, seatsLeftServer: r.seats_left,
    driver: r.driver, rating: null, trips: 0,
    car: r.car || 'Véhicule non précisé', phone: r.phone || '',
    options: r.options || [], meeting: r.meeting || '', desc: r.desc || '',
    mine: !!r.mine, verified: !!r.verified, plate: r.plate || '',
    insurance_status: r.insurance_status || 'missing',
    insurance_expiry: r.insurance_expiry || '',
    driver_key: r.driver_key || '',
    rating_avg: (r.rating_avg === undefined ? null : r.rating_avg),
    rating_count: r.rating_count || 0,
    vehicle: r.vehicle || null,
    meeting_lat: (r.meeting_lat === undefined ? null : r.meeting_lat),
    meeting_lng: (r.meeting_lng === undefined ? null : r.meeting_lng),
    dest_lat: (r.dest_lat === undefined ? null : r.dest_lat),
    dest_lng: (r.dest_lng === undefined ? null : r.dest_lng),
    trip_status: r.trip_status || 'idle', status: r.status || 'active'
  };
}
/* Fusionne les réservations du serveur dans la liste locale (affichage). */
function mergeServerBookings() {
  const localOnly = bookings.filter(function (b) { return !b.serverBookingId; });
  const storedCodes = loadJSON(LS_MEETING_CODES, {});
  const fromServer = serverBookings.map(function (b) {
    return { id: 'sb-' + b.id, serverBookingId: b.id, tripId: 'srv-' + b.ride_id,
      seats: b.seats, at: b.created_at, passenger_verified: !!b.passenger_verified,
      status: b.status || 'confirmed', payment: b.payment || null,
      meeting_code: b.meeting_code || storedCodes[b.ride_id] || null,
      rideSummary: b.ride || null };
  });
  bookings = localOnly.concat(fromServer);
  saveJSON(LS_BOOKINGS, bookings);
}
/* Envoie les trajets publiés hors ligne et la demande de vérification en attente. */
async function syncPending() {
  const pending = myTrips.filter(function (t) { return t.pendingSync; });
  for (const trip of pending) {
    try {
      const res = await apiFetch('/rides', { method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          driver_id: deviceId(), driver: trip.driver, phone: trip.phone,
          type: trip.type, from: trip.from, to: trip.to, date: trip.date,
          time: trip.time, price: trip.price, seats: trip.seats,
          options: trip.options || [], meeting: trip.meeting || '',
          meeting_lat: (trip.meeting_lat === undefined ? null : trip.meeting_lat),
          meeting_lng: (trip.meeting_lng === undefined ? null : trip.meeting_lng),
          desc: trip.desc || '', car: trip.car || ''
        }) });
      if (res.data && res.data.ok && res.data.ride) {
        trip.serverId = res.data.ride.id;
        delete trip.pendingSync;
      }
    } catch (e) { /* reste en attente, nouvel essai au prochain rafraîchissement */ }
  }
  if (pending.length) saveJSON(LS_TRIPS, myTrips);
  if (verification && verification.pendingSync && profile && profile.name && profile.phone) {
    try {
      const res = await apiFetch('/verifications', { method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.assign({ driver_id: deviceId(), driver_name: profile.name,
          driver_phone: profile.phone, plate: verification.plate }, verification.fields || {})) });
      if (res.data && res.data.ok) {
        delete verification.pendingSync;
        verification.status = res.data.status;
        saveJSON(LS_VERIFY, verification);
      }
    } catch (e) { /* reste en attente */ }
  }
}
/* Récupère les données partagées (trajets, réservations, vérification) puis
   rafraîchit l'affichage. Silencieux en cas d'échec : l'appli continue avec
   la démo et les données locales. */
async function refreshServer() {
  if (refreshing) return;
  refreshing = true;
  if (resultsLoadState !== 'ready') resultsLoadState = 'loading';
  try {
    await ensureDevice();
    const ridesRes = await apiFetch('/rides');
    if (ridesRes.status === 200 && ridesRes.data.ok) {
      serverRides = ridesRes.data.rides || [];
      serverOnline = true;
    }
    const myRes = await apiFetch('/rides?driver_id=' + encodeURIComponent(deviceId()));
    if (myRes.status === 200 && myRes.data.ok) {
      myServerTrips = myRes.data.rides || [];
      serverOnline = true;
    }
    const bkRes = await apiFetch('/bookings?passenger_id=' + encodeURIComponent(deviceId()));
    if (bkRes.status === 200 && bkRes.data.ok) {
      serverBookings = bkRes.data.bookings || [];
      mergeServerBookings();
      serverOnline = true;
    }
    const vRes = await apiFetch('/verifications?driver_id=' + encodeURIComponent(deviceId()));
    if (vRes.status === 200 && vRes.data.ok) {
      serverVerification = { status: vRes.data.status, plate: vRes.data.plate || '',
        documents_expired: vRes.data.documents_expired || [],
        documents_expiring_soon: vRes.data.documents_expiring_soon || [] };
      if (serverVerification.status === 'verified' || serverVerification.status === 'pending') {
        verification = Object.assign({}, verification, { status: serverVerification.status, plate: serverVerification.plate });
        saveJSON(LS_VERIFY, verification);
      }
      serverOnline = true;
    }
    const blRes = await apiFetch('/reports?device_id=' + encodeURIComponent(deviceId()));
    if (blRes.status === 200 && blRes.data.ok && Array.isArray(blRes.data.blocked)) {
      blockedKeys = blRes.data.blocked;
      saveJSON(LS_BLOCKED, blockedKeys);
    }
    let session = null;
    try { session = localStorage.getItem(LS_SESSION); } catch (e) {}
    if (session) {
      const aRes = await apiFetch('/accounts');
      if (aRes.status === 200 && aRes.data.ok) {
        account = aRes.data.account;
        saveJSON(LS_ACCOUNT, account);
      } else if (aRes.status === 401) {
        account = null;
        saveJSON(LS_ACCOUNT, null);
        try { localStorage.removeItem(LS_SESSION); } catch (e) {}
      }
    }
    await syncPending();
  } catch (e) { serverOnline = false; }
  refreshing = false;
  /* État explicite : prêt si le serveur a répondu, hors ligne si le
     téléphone n'a pas de réseau, erreur sinon (serveur injoignable). */
  resultsLoadState = serverOnline ? 'ready'
    : (typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'error');
  renderPublishNote();
  refreshResults();
  renderMyTrips();
  renderVerifyStatus();
  renderAccount();
  if (currentDetailId) renderDetail();
  fetchNotifications(); /* Lot 4 : badge cloche à jour */
}
/* Statut de vérification (serveur si connu, sinon local). */
function myVerificationStatus() {
  if (serverVerification && serverVerification.status) return serverVerification.status;
  return verification ? verification.status : 'none';
}
function renderPublishNote() {
  const note = document.getElementById('publish-verify-note');
  if (!note) return;
  const st = myVerificationStatus();
  if (st === 'verified') { note.hidden = true; return; }
  note.hidden = false;
  note.innerHTML = st === 'pending'
    ? '<svg class="ic"><use href="#i-clock"/></svg><span><b>Vérification en cours</b> — vous pourrez publier dès que l\u2019équipe aura validé vos documents (sous 24 h).</span>'
    : '<svg class="ic"><use href="#i-shield"/></svg><span><b>Publier demande une identité vérifiée.</b> Rendez-vous dans l\u2019onglet Profil pour envoyer vos documents.</span>';
}

/* ---------- Géolocalisation : voitures près de moi ---------- */
function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLng = (lng2 - lng1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.asin(Math.sqrt(a));
}
function placeCoords(name) { return PLACE_COORDS[name] || null; }
function tripDistanceKm(trip) {
  if (!userPos) return null;
  const c = placeCoords(trip.from);
  if (!c) return null;
  return haversineKm(userPos.lat, userPos.lng, c[0], c[1]);
}
function fmtDist(km) {
  if (km === null || km === undefined) return '';
  if (km < 0.1) return 'ici';
  if (km < 1) return 'à ' + Math.round(km * 1000) + ' m';
  if (km < 10) return 'à ' + km.toFixed(1).replace('.', ',') + ' km';
  return 'à ' + Math.round(km) + ' km';
}
function nearbyTrips(list, type) {
  if (!userPos) return [];
  const radius = GEO_RADIUS_KM[type] || 10;
  return list.filter(function (t) {
    const d = tripDistanceKm(t);
    return d !== null && d <= radius;
  }).sort(function (a, b) { return tripDistanceKm(a) - tripDistanceKm(b); });
}
function sortByDistance(list) {
  if (!userPos) return list;
  return list.slice().sort(function (a, b) {
    const da = tripDistanceKm(a), db = tripDistanceKm(b);
    if (da === null) return 1;
    if (db === null) return -1;
    return da - db;
  });
}

/* ---------- Vérification conducteurs ---------- */
function driverVerification(trip) {
  if (trip.server) {
    return { status: trip.verified ? 'verified' : 'none', plate: trip.plate || '' };
  }
  if (trip.mine) {
    const st = myVerificationStatus();
    const plate = (serverVerification && serverVerification.plate) || (verification && verification.plate) || '';
    if (st === 'verified') return { status:'verified', plate: plate };
    if (st === 'pending') return { status:'pending', plate: plate };
    return { status:'none', plate: '' };
  }
  return { status: trip.verified ? 'verified' : 'none', plate: trip.plate || '' };
}
function verifyBadgeHTML(v) {
  if (v.status === 'verified') return '<span class="pill verified"><svg class="ic"><use href="#i-shield"/></svg>Vérifié</span>';
  if (v.status === 'pending') return '<span class="pill pending"><svg class="ic"><use href="#i-clock"/></svg>Vérification en cours</span>';
  return '';
}
function insuranceLineHTML(trip) {
  const st = trip.insurance_status || 'missing';
  const exp = trip.insurance_expiry ? ' (expiration déclarée : ' + esc(trip.insurance_expiry) + ')' : '';
  const base = ' Yaaden ne fournit aucune assurance et ne promet aucune couverture : en cas de sinistre, c\u2019est l\u2019assurance du conducteur qui s\u2019applique.';
  if (st === 'verified_document') return '<div class="verify-line ok"><svg class="ic"><use href="#i-shield"/></svg><span><b>Assurance : document contrôlé</b> par l\u2019équipe Yaaden' + exp + '.' + base + '</span></div>';
  if (st === 'declared') return '<div class="verify-line pending"><svg class="ic"><use href="#i-clock"/></svg><span><b>Assurance déclarée</b> par le conducteur, document pas encore contrôlé' + exp + '.' + base + '</span></div>';
  if (st === 'expired') return '<div class="verify-line none"><svg class="ic"><use href="#i-shield"/></svg><span><b>Assurance déclarée expirée.</b>' + base + '</span></div>';
  return '<div class="verify-line none"><svg class="ic"><use href="#i-shield"/></svg><span><b>Assurance non déclarée</b> par le conducteur.' + base + '</span></div>';
}
function verifyLineHTML(v, trip) {
  if (v.status === 'verified') {
    /* Coches uniquement pour les documents réellement contrôlés :
       pièce d'identité + permis (badge vérifié), assurance seulement
       si son document a été contrôlé (jamais sur simple déclaration). */
    let docs = '<span class="doc-check"><svg class="ic"><use href="#i-check"/></svg>Pièce d\u2019identité</span>' +
      '<span class="doc-check"><svg class="ic"><use href="#i-check"/></svg>Permis de conduire</span>';
    if (trip && trip.insurance_status === 'verified_document') {
      docs += '<span class="doc-check"><svg class="ic"><use href="#i-check"/></svg>Assurance (document contrôlé)</span>';
    }
    return '<div class="verify-line ok"><svg class="ic"><use href="#i-shield"/></svg><span><b>Conducteur vérifié</b> — documents contrôlés par l\u2019équipe Yaaden.' +
      '<span class="doc-checks">' + docs + '</span></span></div>';
  }
  if (v.status === 'pending') return '<div class="verify-line pending"><svg class="ic"><use href="#i-clock"/></svg><span><b>Vérification en cours</b> — documents envoyés, contrôle sous 24 h.</span></div>';
  return '<div class="verify-line none"><svg class="ic"><use href="#i-shield"/></svg><span><b>Identité non vérifiée.</b> Échangez sur WhatsApp avec le conducteur avant le départ.</span></div>';
}

/* ---------- Alerte d'arrivée ---------- */
function getTripStatus(id) {
  const trip = findTrip(id);
  if (trip && trip.server) {
    return trip.trip_status && trip.trip_status !== 'idle' ? trip.trip_status : null;
  }
  return tripStatus[id] || null;
}
function setTripStatus(id, status) {
  const trip = findTrip(id);
  if (trip && trip.server) {
    // Optimiste : on affiche tout de suite, on envoie au serveur en fond.
    const prev = trip.trip_status;
    trip.trip_status = status || 'idle';
    const srv = serverRides.find(function (r) { return r.id === trip.serverId; });
    if (srv) srv.trip_status = status || 'idle';
    apiFetch('/trip-status', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ride_id: trip.serverId, driver_id: deviceId(), status: status || 'idle' }) })
      .then(function (res) {
        if (!res.data || !res.data.ok) throw new Error('refusé');
      })
      .catch(function () {
        trip.trip_status = prev;
        if (srv) srv.trip_status = prev;
        refreshResults();
        renderMyTrips();
        toast('Impossible d\u2019envoyer le signal — vérifiez votre connexion.');
      });
    return;
  }
  if (status) tripStatus[id] = status; else delete tripStatus[id];
  saveJSON(LS_STATUS, tripStatus);
}
function arrivalBadgeHTML(trip) {
  const s = getTripStatus(trip.id);
  if (s === 'arrived') return '<span class="pill arrived"><svg class="ic"><use href="#i-pin"/></svg>Le conducteur est arrivé</span>';
  if (s === 'arriving') return '<span class="pill arriving"><svg class="ic"><use href="#i-car"/></svg>Le conducteur arrive</span>';
  return '';
}
function arrivalStatusHTML(trip) {
  const s = getTripStatus(trip.id);
  if (s === 'arrived') return '<div class="arrival-status arrived"><svg class="ic"><use href="#i-pin"/></svg><span><b>Le conducteur est arrivé</b> au point de rendez-vous.</span></div>';
  if (s === 'arriving') return '<div class="arrival-status arriving"><svg class="ic"><use href="#i-car"/></svg><span><b>Le conducteur arrive</b> — il est tout près.</span></div>';
  return '<div class="arrival-status idle"><svg class="ic"><use href="#i-clock"/></svg><span>Le conducteur vous préviendra quand il sera à côté.</span></div>';
}


/* ---------- Lot 3 : carte, suivi de trajet, SOS ---------- */
/* Carte Leaflet + tuiles OpenStreetMap (gratuites, sans clé), chargée
   paresseusement uniquement quand une carte s'affiche. Si Leaflet ou les
   tuiles sont injoignables, repli propre : coordonnées + lien OpenStreetMap. */
let leafletPromise = null;
const liveMaps = {};       /* id conteneur -> instance Leaflet */
const mapSignatures = {};  /* id conteneur -> signature des points affichés */
const liveData = {};       /* serverId -> dernière réponse GET /trip-status */
const liveTimers = {};     /* id panneau -> minuteur de polling */
const liveLastPoll = {};   /* serverId -> horodatage du dernier polling */
const livePrevStatus = {}; /* serverId -> statut précédent (notifications) */
const panelTrips = {};     /* id panneau -> instantané du trajet */
let shareLinks = loadJSON(LS_SHARE_LINKS, {});
let sharingState = { rideId: null, watchId: null, lastSent: 0, active: false };
let suiviTimer = null;
let currentSosTripId = null;

function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  if (leafletPromise) return leafletPromise;
  leafletPromise = new Promise(function (resolve, reject) {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = LEAFLET_CSS;
    document.head.appendChild(css);
    const script = document.createElement('script');
    script.src = LEAFLET_JS;
    script.async = true;
    const timer = setTimeout(function () { reject(new Error('Leaflet injoignable')); }, 8000);
    script.onload = function () {
      clearTimeout(timer);
      if (window.L) resolve(window.L); else reject(new Error('Leaflet absent'));
    };
    script.onerror = function () { clearTimeout(timer); reject(new Error('Leaflet injoignable')); };
    document.head.appendChild(script);
  });
  leafletPromise.catch(function () { leafletPromise = null; });
  return leafletPromise;
}
function validCoord(lat, lng) {
  return typeof lat === 'number' && typeof lng === 'number' &&
    isFinite(lat) && isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
}
function fmtCoord(lat, lng) {
  return lat.toFixed(5).replace('.', ',') + ', ' + lng.toFixed(5).replace('.', ',');
}
function osmLink(lat, lng) {
  return 'https://www.openstreetmap.org/?mlat=' + lat + '&mlon=' + lng + '#map=15/' + lat + '/' + lng;
}
/* Coordonnées du rendez-vous et de la destination : précises si le serveur
   les fournit, sinon approximatives (centre du lieu connu). */
function tripCoords(trip) {
  const fromC = placeCoords(trip.from);
  const toC = placeCoords(trip.to);
  const meeting = validCoord(trip.meeting_lat, trip.meeting_lng)
    ? { lat: trip.meeting_lat, lng: trip.meeting_lng, precise: true }
    : (fromC ? { lat: fromC[0], lng: fromC[1], precise: false } : null);
  const dest = validCoord(trip.dest_lat, trip.dest_lng)
    ? { lat: trip.dest_lat, lng: trip.dest_lng, precise: true }
    : (toC ? { lat: toC[0], lng: toC[1], precise: false } : null);
  return { meeting: meeting, dest: dest };
}
/* Estimation honnête : distance à vol d'oiseau × 1,3 (détours de route),
   25 km/h en ville, 50 km/h entre villes. Toujours étiquetée « estimation ». */
function estimateRoute(a, b, type) {
  if (!a || !b) return null;
  const km = haversineKm(a.lat, a.lng, b.lat, b.lng) * 1.3;
  const speed = type === 'ville' ? 25 : 50;
  return { km: km, minutes: Math.max(1, Math.round(km / speed * 60)) };
}
function fmtKm(km) {
  if (km < 1) return Math.round(km * 1000) + ' m';
  return km.toFixed(1).replace('.', ',') + ' km';
}
function fmtMinutes(min) {
  if (min < 60) return min + ' min';
  const h = Math.floor(min / 60), m = min % 60;
  return h + ' h' + (m ? ' ' + pad(m) : '');
}
function estimateHTML(trip) {
  const c = tripCoords(trip);
  const est = estimateRoute(c.meeting, c.dest, trip.type);
  if (!est) return '';
  return '<p class="map-estimate"><svg class="ic"><use href="#i-car"/></svg><span>' +
    esc(trip.from) + ' → ' + esc(trip.to) + ' : environ <b>' + esc(fmtKm(est.km)) +
    '</b>, <b>' + esc(fmtMinutes(est.minutes)) + '</b> de route ' +
    '<span class="estimate-tag">(estimation)</span>.</span></p>';
}
function mapFallbackHTML(points) {
  const items = points.map(function (pt) {
    return '<li><b>' + esc(pt.label) + '</b> : ' + esc(fmtCoord(pt.lat, pt.lng)) +
      (pt.precise === false ? ' (point approximatif)' : '') + '</li>';
  }).join('');
  const first = points[0];
  return '<div class="map-fallback"><p><b>Carte</b> — si elle ne s’affiche pas ' +
    '(connexion faible), voici les coordonnées :</p><ul>' + items + '</ul>' +
    (first ? '<a class="btn btn-outline btn-small" href="' + osmLink(first.lat, first.lng) +
      '" target="_blank" rel="noopener">Ouvrir dans OpenStreetMap</a>' : '') + '</div>';
}
/* Affiche une carte dans le conteneur (repli coordonnées d'abord, Leaflet
   ensuite si le réseau le permet). points : [{lat,lng,label,kind,precise}] */
function mountMap(elId, points) {
  const el = document.getElementById(elId);
  if (!el) return;
  const pts = (points || []).filter(function (pt) { return pt && validCoord(pt.lat, pt.lng); });
  const signature = pts.map(function (pt) {
    return pt.kind + ':' + pt.lat.toFixed(5) + ',' + pt.lng.toFixed(5);
  }).join('|');
  if (mapSignatures[elId] === signature && el.innerHTML) return; /* déjà affichée */
  mapSignatures[elId] = signature;
  if (liveMaps[elId]) {
    try { liveMaps[elId].remove(); } catch (e) {}
    delete liveMaps[elId];
  }
  if (!pts.length) {
    el.innerHTML = '<div class="map-fallback"><p>Coordonnées non disponibles pour ce trajet.</p></div>';
    return;
  }
  el.innerHTML = mapFallbackHTML(pts);
  loadLeaflet().then(function (L) {
    const box = document.getElementById(elId);
    if (!box || box !== el) return; /* écran quitté entre-temps */
    box.innerHTML = '';
    const map = L.map(box, { scrollWheelZoom: false });
    liveMaps[elId] = map;
    const tiles = L.tileLayer(OSM_TILES, {
      maxZoom: 18,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>'
    }).addTo(map);
    /* Échec des tuiles (403, connexion faible…) : si aucune tuile ne
       charge et que les erreurs s'accumulent, on revient au repli
       coordonnées au lieu d'une carte cassée. */
    let tileLoaded = false, tileErrors = 0;
    tiles.on('tileload', function () { tileLoaded = true; });
    tiles.on('tileerror', function () {
      tileErrors++;
      if (tileLoaded || tileErrors < 3) return;
      if (document.getElementById(elId) !== box) return;
      try { map.remove(); } catch (e) {}
      delete liveMaps[elId];
      box.innerHTML = '<div class="map-fallback"><p><b>Carte indisponible</b> ' +
        '(les tuiles OpenStreetMap ne chargent pas — connexion faible ?). ' +
        'Voici les coordonnées :</p></div>' + mapFallbackHTML(pts);
    });
    /* Légende des points (rendez-vous / conducteur / arrivée). */
    const legend = L.control({ position: 'bottomleft' });
    legend.onAdd = function () {
      const div = L.DomUtil.create('div', 'map-legend');
      div.style.cssText = 'background:rgba(255,255,255,.92);border-radius:8px;' +
        'padding:4px 8px;font-size:11px;line-height:1.5;color:#2B2118';
      div.innerHTML = '<span><i style="display:inline-block;width:9px;height:9px;border-radius:50%;background:#00B894"></i> Rendez-vous</span> ' +
        '<span><i style="display:inline-block;width:9px;height:9px;border-radius:50%;background:#FF5A6E"></i> Conducteur</span> ' +
        '<span><i style="display:inline-block;width:9px;height:9px;border-radius:50%;background:#FFC531"></i> Arrivée</span>';
      return div;
    };
    legend.addTo(map);
    const colors = { meeting: '#00B894', dest: '#FFC531', driver: '#FF5A6E', me: '#4D9DE0' };
    const latlngs = pts.map(function (pt) { return [pt.lat, pt.lng]; });
    if (latlngs.length > 1) {
      L.polyline(latlngs, { color: '#3DDC97', weight: 3, dashArray: '6 6' }).addTo(map);
    }
    pts.forEach(function (pt) {
      L.circleMarker([pt.lat, pt.lng], {
        radius: 9, color: '#0B1F33', weight: 2,
        fillColor: colors[pt.kind] || '#3DDC97', fillOpacity: 1
      }).addTo(map).bindPopup(esc(pt.label));
    });
    if (latlngs.length > 1) map.fitBounds(latlngs, { padding: [28, 28] });
    else map.setView(latlngs[0], 14);
    setTimeout(function () { try { map.invalidateSize(); } catch (e) {} }, 60);
  }).catch(function () { /* repli coordonnées déjà affiché */ });
}
function tripMapPoints(trip, live) {
  const c = tripCoords(trip);
  const pts = [];
  if (c.meeting) pts.push({ lat: c.meeting.lat, lng: c.meeting.lng, precise: c.meeting.precise,
    kind: 'meeting', label: 'Rendez-vous : ' + (trip.meeting || trip.from) });
  if (live && live.location && validCoord(live.location.lat, live.location.lng)) {
    pts.push({ lat: live.location.lat, lng: live.location.lng, precise: true,
      kind: 'driver', label: 'Conducteur : ' + trip.driver });
  }
  if (c.dest) pts.push({ lat: c.dest.lat, lng: c.dest.lng, precise: c.dest.precise,
    kind: 'dest', label: 'Arrivée : ' + trip.to });
  return pts;
}

/* ----- Suivi temps réel (polling 15 s, écran visible uniquement) ----- */
const TRIP_STATUS_LABELS = {
  idle: 'En attente du départ',
  arriving: 'Le conducteur est en route',
  arrived: 'Le conducteur est arrivé au rendez-vous',
  in_progress: 'Trajet en cours',
  finished: 'Trajet terminé'
};
function effectiveStatus(trip) {
  const live = trip.serverId ? liveData[trip.serverId] : null;
  return (live && live.trip_status) || trip.trip_status || 'idle';
}
function alertsHTML(trip) {
  const live = trip.serverId ? liveData[trip.serverId] : null;
  if (!live || !live.alerts || effectiveStatus(trip) !== 'in_progress') return '';
  let html = '';
  if (live.alerts.stopped_long) {
    html += '<div class="live-alert" role="status"><svg class="ic"><use href="#i-clock"/></svg>' +
      '<span><b>Le trajet semble arrêté depuis un moment.</b> C’est peut-être un embouteillage ' +
      'ou une pause. Si vous êtes inquiet, contactez le conducteur ou utilisez le bouton SOS. ' +
      'Yaaden ne peut pas intervenir directement sur place.</span></div>';
  }
  if (live.alerts.deviation) {
    html += '<div class="live-alert" role="status"><svg class="ic"><use href="#i-pin"/></svg>' +
      '<span><b>Le trajet semble s’écarter de l’itinéraire habituel.</b> Cela peut être un détour ' +
      'normal (route coupée, dépose). Si quelque chose vous semble anormal, parlez-en au conducteur ' +
      'ou utilisez le bouton SOS.</span></div>';
  }
  return html;
}
function sosButtonHTML(trip) {
  const st = effectiveStatus(trip);
  if (['arriving', 'arrived', 'in_progress'].indexOf(st) === -1) return '';
  return '<button type="button" class="btn btn-sos btn-small" data-sos-open="' + esc(trip.id) + '" ' +
    'aria-label="SOS — aide urgente pendant le trajet">' +
    '<svg class="ic"><use href="#i-shield"/></svg> SOS — aide urgente</button>';
}
async function fetchTripStatus(serverId) {
  const res = await apiFetch('/trip-status?ride_id=' + encodeURIComponent(serverId));
  if (res.status === 200 && res.data && res.data.ok !== false &&
      (res.data.trip_status || res.data.location !== undefined)) {
    return res.data;
  }
  if (res.status === 200 && res.data && res.data.trip_status) return res.data;
  return null;
}
async function pollPanel(el) {
  const serverId = el.dataset.rideId;
  if (!serverId || document.hidden) return;
  try {
    const data = await fetchTripStatus(serverId);
    if (!data) return;
    liveLastPoll[serverId] = Date.now();
    const prev = livePrevStatus[serverId];
    liveData[serverId] = data;
    livePrevStatus[serverId] = data.trip_status || 'idle';
    /* Notification dans l'application quand le conducteur approche/arrive. */
    if (el.dataset.liveKind.indexOf('passenger') === 0 && prev &&
        prev !== data.trip_status &&
        ['arriving', 'arrived', 'in_progress', 'finished'].indexOf(data.trip_status) !== -1) {
      toast(TRIP_STATUS_LABELS[data.trip_status] + '.');
    }
    if (document.getElementById(el.id) === el) updateLivePanel(el);
  } catch (e) { /* suivi momentanément indisponible : on garde le dernier état */ }
}
function attachLivePanels(root) {
  if (!root) return;
  root.querySelectorAll('.live-panel').forEach(function (el) {
    if (liveTimers[el.id]) { clearInterval(liveTimers[el.id]); delete liveTimers[el.id]; }
    const serverId = el.dataset.rideId;
    if (!liveLastPoll[serverId] || Date.now() - liveLastPoll[serverId] > 10000) {
      pollPanel(el);
    }
    liveTimers[el.id] = setInterval(function () {
      if (document.getElementById(el.id) !== el) {
        clearInterval(liveTimers[el.id]);
        delete liveTimers[el.id];
        return;
      }
      if (!document.hidden) pollPanel(el);
    }, 15000);
  });
}
function stopLivePolling(prefix) {
  Object.keys(liveTimers).forEach(function (id) {
    if (!prefix || id.indexOf(prefix) === 0) {
      clearInterval(liveTimers[id]);
      delete liveTimers[id];
    }
  });
}
function updateLivePanel(el) {
  const trip = findTrip(el.dataset.tripId) || panelTrips[el.id];
  if (!trip) return;
  panelTrips[el.id] = trip;
  const codeInput = el.querySelector('[data-driver-code]');
  const codeVal = codeInput ? codeInput.value : '';
  if (el.dataset.liveKind === 'driver') {
    el.innerHTML = driverPanelInner(trip);
  } else {
    const booking = myBookingFor(trip.id);
    el.innerHTML = passengerPanelInner(trip, booking, el.id);
    mountMap('map-' + el.id, tripMapPoints(trip, liveData[trip.serverId]));
  }
  if (codeVal) {
    const input = el.querySelector('[data-driver-code]');
    if (input) input.value = codeVal;
  }
}
async function postTripAction(payload) {
  await ensureDevice();
  const res = await apiFetch('/trip-status', { method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload) });
  if (!res.data || !res.data.ok) {
    throw new Error((res.data && res.data.error) || 'Action impossible pour le moment.');
  }
  return res.data;
}
function refreshPanelByRide(serverId) {
  document.querySelectorAll('.live-panel').forEach(function (el) {
    if (el.dataset.rideId === String(serverId)) updateLivePanel(el);
  });
}

/* ----- Panneau conducteur (Mes trajets publiés avec réservations) ----- */
function driverPanelHTML(trip) {
  const id = 'live-driver-' + trip.serverId;
  panelTrips[id] = trip;
  return '<div class="live-panel" id="' + esc(id) + '" data-live-kind="driver" ' +
    'data-ride-id="' + esc(trip.serverId) + '" data-trip-id="' + esc(trip.id) + '">' +
    driverPanelInner(trip) + '</div>';
}
function driverPanelInner(trip) {
  const live = liveData[trip.serverId] || {};
  const st = effectiveStatus(trip);
  const sharing = sharingState.active && sharingState.rideId === trip.serverId;
  const present = !!live.driver_present_at;
  const dis = function (cond) { return cond ? ' disabled' : ''; };
  let html = '<div class="live-head"><strong>Votre fil en direct</strong>' +
    '<span class="live-status">' + esc(TRIP_STATUS_LABELS[st] || st) + '</span></div>' +
    alertsHTML(trip);
  html += '<div class="live-actions">' +
    (sharing
      ? '<button type="button" class="btn btn-danger btn-small" data-live-action="stop-sharing" data-ride-id="' + esc(trip.serverId) + '">Arrêter le partage de position</button>'
      : '<button type="button" class="btn btn-primary btn-small" data-live-action="share-location" data-ride-id="' + esc(trip.serverId) + '"' + dis(st === 'finished') + '><svg class="ic"><use href="#i-pin"/></svg> Partager ma position</button>') +
    '<button type="button" class="btn btn-outline btn-small" data-live-action="en-route" data-ride-id="' + esc(trip.serverId) + '"' +
      dis(st !== 'idle') + '>Je suis en route</button>' +
    '<button type="button" class="btn btn-outline btn-small" data-live-action="arrived" data-ride-id="' + esc(trip.serverId) + '"' +
      dis(st === 'arrived' || st === 'in_progress' || st === 'finished') + '>Je suis arrivé</button>' +
    '<button type="button" class="btn btn-outline btn-small" data-live-action="presence" data-ride-id="' + esc(trip.serverId) + '"' +
      dis(present || st === 'finished') + '>' + (present ? 'Présence confirmée' : 'Je suis au rendez-vous') + '</button>' +
    '</div>';
  if (sharing) {
    html += '<p class="live-note">Votre position est partagée avec vos passagers confirmés uniquement. ' +
      'Elle s’arrête quand vous touchez « Arrêter », quittez cet écran ou terminez le trajet.</p>';
  }
  html += '<div class="live-start">' +
    '<label class="field"><span class="field-label">Code du passager (4 chiffres, il vous le montre)</span>' +
    '<input type="text" inputmode="numeric" maxlength="4" placeholder="1234" data-driver-code="' + esc(trip.serverId) + '"></label>' +
    '<button type="button" class="btn btn-primary btn-small" data-live-action="start" data-ride-id="' + esc(trip.serverId) + '"' +
      dis(st !== 'arrived') + '>Démarrer le trajet</button>' +
    (st !== 'arrived' && st !== 'in_progress' && st !== 'finished'
      ? '<p class="live-note">Signalez d’abord « Je suis arrivé », puis saisissez le code du passager pour démarrer.</p>' : '') +
    '</div>' +
    '<div class="live-actions">' +
    '<button type="button" class="btn btn-navy btn-small" data-live-action="finish" data-ride-id="' + esc(trip.serverId) + '"' +
      dis(st !== 'in_progress') + '>Terminer le trajet</button>' +
    '<button type="button" class="btn btn-outline btn-small btn-report" data-sos-open="' + esc(trip.id) + '">' +
      '<svg class="ic"><use href="#i-shield"/></svg> Signaler un problème</button>' +
    sosButtonHTML(trip) +
    '</div>';
  return html;
}

/* ----- Panneau passager (réservation confirmée) ----- */
function passengerPanelHTML(trip, booking, suffix) {
  const id = 'live-passenger' + (suffix ? '-' + suffix : '') + '-' + trip.serverId;
  panelTrips[id] = trip;
  return '<div class="live-panel" id="' + esc(id) + '" data-live-kind="passenger' +
    (suffix ? '-' + suffix : '') + '" data-ride-id="' + esc(trip.serverId) +
    '" data-trip-id="' + esc(trip.id) + '">' +
    passengerPanelInner(trip, booking, id) + '</div>';
}
function passengerPanelInner(trip, booking, panelId) {
  const live = liveData[trip.serverId] || {};
  const st = effectiveStatus(trip);
  const code = live.my_meeting_code || (booking && booking.meeting_code) || null;
  const present = !!live.my_passenger_present_at;
  const share = shareLinks[trip.serverId];
  let html = '<div class="live-presquile"><img src="assets/hero-conakry-nuit.svg" ' +
    'alt="Presqu’île de Conakry la nuit, itinéraire pointillé menthe" loading="lazy"></div>' +
    '<div class="live-head"><strong>Votre fil en direct</strong>' +
    '<span class="live-status">' + esc(TRIP_STATUS_LABELS[st] || st) + '</span></div>' +
    alertsHTML(trip);
  if (code) {
    html += '<div class="meeting-code"><span>Votre code de rendez-vous — montrez-le au conducteur</span>' +
      '<strong>' + esc(code) + '</strong></div>' +
      yaaTipHTML('dites ce code au conducteur avant de monter, il confirme que c’est bien votre place.');
  }
  html += '<div class="yaaden-map" id="map-' + esc(panelId) + '"></div>' + estimateHTML(trip);
  /* Position du conducteur : distance, arrivée estimée, ancienneté. */
  if (live.location && validCoord(live.location.lat, live.location.lng)) {
    const c = tripCoords(trip);
    const est = c.meeting
      ? estimateRoute({ lat: live.location.lat, lng: live.location.lng }, c.meeting, trip.type)
      : null;
    const ageMin = live.location.at
      ? Math.max(0, Math.round((Date.now() - new Date(live.location.at).getTime()) / 60000))
      : null;
    html += '<p class="live-note">' +
      (est ? 'Conducteur à environ <b>' + esc(fmtKm(est.km)) + '</b> du rendez-vous · ' +
        'arrivée estimée dans <b>' + esc(fmtMinutes(est.minutes)) + '</b> (estimation). ' : '') +
      (live.location_stale || (ageMin !== null && ageMin >= 2)
        ? 'Position d’il y a ' + (ageMin === null ? 'quelques' : ageMin) + ' min — elle peut ne plus être à jour.'
        : 'Position récente du conducteur.') + '</p>';
  } else if (st !== 'finished') {
    html += '<p class="live-note">' + (live.sharing
      ? 'Le conducteur partage sa position : elle apparaîtra ici dès sa réception.'
      : 'Le conducteur ne partage pas encore sa position. Il vous préviendra quand il approchera.') + '</p>';
  }
  /* Actions bien distinctes : Contacter / Signaler / SOS. Le partage
     du trajet à un proche suit juste en dessous. */
  const contactMsg = 'Bonjour ' + trip.driver + ' ! Je suis votre passager Yaaden pour le trajet ' +
    trip.from + ' → ' + trip.to + ' du ' + shortDate(trip.date) + ' à ' + trip.time + '.';
  html += '<div class="live-actions">' +
    '<button type="button" class="btn btn-primary btn-small" data-live-action="presence" data-ride-id="' + esc(trip.serverId) + '"' +
      (present || st === 'finished' ? ' disabled' : '') + '>' +
      (present ? 'Présence confirmée' : 'Je suis au rendez-vous') + '</button>' +
    (trip.phone
      ? '<a class="btn btn-wa btn-small btn-contact" href="' + waLink(trip.phone, contactMsg) +
        '" target="_blank" rel="noopener"><svg class="ic"><use href="#i-wa"/></svg> Contacter le conducteur</a>'
      : (booking && booking.serverBookingId
        ? '<button type="button" class="btn btn-primary btn-small btn-contact" data-msg-open="' +
          esc(booking.serverBookingId) + '" data-msg-title="Messages — ' + esc(trip.driver) +
          '"><svg class="ic"><use href="#i-chat"/></svg> Contacter le conducteur</button>'
        : '')) +
    '<button type="button" class="btn btn-outline btn-small btn-report" data-sos-open="' + esc(trip.id) + '">' +
      '<svg class="ic"><use href="#i-shield"/></svg> Signaler un problème</button>' +
    sosButtonHTML(trip) +
    '</div>';
  /* Partage du trajet à un proche (lien temporaire révocable). */
  if (share && share.url) {
    html += '<div class="share-box"><p class="live-note">Lien de suivi actif' +
      (share.expires_at ? ' jusqu’au ' + esc(new Date(share.expires_at).toLocaleString('fr-FR')) : '') +
      ' — toute personne ayant le lien peut suivre ce trajet.</p>' +
      '<input type="text" readonly value="' + esc(share.url) + '" data-share-url>' +
      '<div class="live-actions">' +
      '<a class="btn btn-wa btn-small" href="https://wa.me/?text=' +
        encodeURIComponent('Suis mon trajet Yaaden ' + trip.from + ' → ' + trip.to + ' ici : ' + share.url) +
        '" target="_blank" rel="noopener"><svg class="ic"><use href="#i-wa"/></svg> Envoyer sur WhatsApp</a>' +
      '<button type="button" class="btn btn-outline btn-small" data-live-action="copy-share" data-ride-id="' + esc(trip.serverId) + '">Copier le lien</button>' +
      '<button type="button" class="btn btn-danger btn-small" data-live-action="revoke-share" data-ride-id="' + esc(trip.serverId) + '">Révoquer le lien</button>' +
      '</div></div>';
  } else {
    html += '<div class="live-actions"><button type="button" class="btn btn-outline btn-small btn-share-trip" ' +
      'data-live-action="create-share" data-ride-id="' + esc(trip.serverId) + '"' +
      (st === 'finished' ? ' disabled' : '') + '>' +
      '<svg class="ic"><use href="#i-send"/></svg> Partager mon trajet à un proche</button></div>';
  }
  return html;
}

/* ----- Partage de position du conducteur (watchPosition, envoi ≥ 15 s) ----- */
function startSharing(serverId) {
  if (!('geolocation' in navigator) || !navigator.geolocation.watchPosition) {
    toast('La géolocalisation n’est pas disponible sur cet appareil.');
    return;
  }
  stopSharing(false);
  sharingState = { rideId: serverId, watchId: null, lastSent: 0, active: true };
  toast('Partage de position activé — visible par vos passagers confirmés uniquement.');
  sharingState.watchId = navigator.geolocation.watchPosition(function (pos) {
    const now = Date.now();
    if (now - sharingState.lastSent < 15000) return;
    sharingState.lastSent = now;
    postTripAction({ action: 'share_location', ride_id: serverId, driver_id: deviceId(),
      lat: pos.coords.latitude, lng: pos.coords.longitude,
      accuracy: pos.coords.accuracy || null })
      .then(function () {
        if (!liveData[serverId]) liveData[serverId] = {};
        liveData[serverId].sharing = true;
        liveData[serverId].location = { lat: pos.coords.latitude, lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy || null, at: new Date().toISOString() };
      })
      .catch(function () { /* nouvel essai à la prochaine position */ });
  }, function () {
    toast('Position refusée ou indisponible. Autorisez la localisation pour Yaaden dans les réglages de votre téléphone, puis réessayez.');
    stopSharing(true);
    refreshPanelByRide(serverId);
  }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 });
  refreshPanelByRide(serverId);
}
function stopSharing(notifyServer) {
  if (!sharingState.active) return;
  const serverId = sharingState.rideId;
  if (sharingState.watchId !== null && navigator.geolocation &&
      navigator.geolocation.clearWatch) {
    navigator.geolocation.clearWatch(sharingState.watchId);
  }
  sharingState = { rideId: null, watchId: null, lastSent: 0, active: false };
  if (liveData[serverId]) liveData[serverId].sharing = false;
  if (notifyServer && serverId) {
    postTripAction({ action: 'stop_sharing', ride_id: serverId, driver_id: deviceId() })
      .catch(function () {});
  }
}

/* ----- Actions des panneaux ----- */
async function handleLiveAction(btn) {
  const action = btn.dataset.liveAction;
  const serverId = btn.dataset.rideId;
  const panel = btn.closest('.live-panel');
  const trip = panel ? (findTrip(panel.dataset.tripId) || panelTrips[panel.id]) : null;
  try {
    if (action === 'share-location') { startSharing(serverId); return; }
    if (action === 'stop-sharing') {
      stopSharing(true);
      toast('Partage de position arrêté.');
      refreshPanelByRide(serverId);
      return;
    }
    if (action === 'copy-share') {
      const share = shareLinks[serverId];
      if (share && navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(share.url);
        toast('Lien de suivi copié.');
      } else {
        toast('Copiez le lien affiché ci-dessus.');
      }
      return;
    }
    btn.disabled = true;
    if (action === 'en-route' || action === 'arrived') {
      const status = action === 'en-route' ? 'arriving' : 'arrived';
      await postTripAction({ ride_id: serverId, driver_id: deviceId(), status: status });
      if (!liveData[serverId]) liveData[serverId] = {};
      liveData[serverId].trip_status = status;
      if (trip) trip.trip_status = status;
      toast(status === 'arrived' ? 'Vos passagers sont prévenus : vous êtes arrivé.'
        : 'Vos passagers sont prévenus : vous êtes en route.');
    } else if (action === 'presence') {
      await postTripAction({ action: 'confirm_presence', ride_id: serverId, device_id: deviceId() });
      if (!liveData[serverId]) liveData[serverId] = {};
      if (panel && panel.dataset.liveKind === 'driver') {
        liveData[serverId].driver_present_at = new Date().toISOString();
      } else {
        liveData[serverId].my_passenger_present_at = new Date().toISOString();
      }
      toast('Présence confirmée au point de rendez-vous.');
    } else if (action === 'start') {
      const input = panel ? panel.querySelector('[data-driver-code]') : null;
      const code = input ? input.value.trim() : '';
      if (!/^\d{4}$/.test(code)) {
        toast('Saisissez le code à 4 chiffres montré par le passager.');
        btn.disabled = false;
        return;
      }
      await postTripAction({ action: 'start', ride_id: serverId, driver_id: deviceId(), code: code });
      if (!liveData[serverId]) liveData[serverId] = {};
      liveData[serverId].trip_status = 'in_progress';
      if (trip) trip.trip_status = 'in_progress';
      toast('Trajet démarré. Bonne route !');
    } else if (action === 'finish') {
      await postTripAction({ action: 'finish', ride_id: serverId, driver_id: deviceId() });
      stopSharing(false);
      if (!liveData[serverId]) liveData[serverId] = {};
      liveData[serverId].trip_status = 'finished';
      liveData[serverId].location = null;
      if (trip) trip.trip_status = 'finished';
      toast('Trajet terminé. Merci !');
    } else if (action === 'create-share') {
      const data = await postTripAction({ action: 'create_share', ride_id: serverId,
        device_id: deviceId() });
      const base = /^https?:$/.test(window.location.protocol)
        ? window.location.origin + window.location.pathname
        : 'https://yaaden.vercel.app/';
      const url = base + '?suivi=' + encodeURIComponent(data.share_token);
      shareLinks[serverId] = { token: data.share_token, expires_at: data.expires_at || null, url: url };
      saveJSON(LS_SHARE_LINKS, shareLinks);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        try { await navigator.clipboard.writeText(url); toast('Lien de suivi créé et copié.'); }
        catch (e) { toast('Lien de suivi créé — copiez-le ci-dessous.'); }
      } else {
        toast('Lien de suivi créé — copiez-le ci-dessous.');
      }
    } else if (action === 'revoke-share') {
      const share = shareLinks[serverId];
      if (share) {
        await postTripAction({ action: 'revoke_share', share_token: share.token,
          device_id: deviceId() });
        delete shareLinks[serverId];
        saveJSON(LS_SHARE_LINKS, shareLinks);
      }
      toast('Lien de suivi révoqué : il ne fonctionne plus.');
    }
    refreshPanelByRide(serverId);
  } catch (err) {
    toast(err.message || 'Action impossible pour le moment.');
    refreshPanelByRide(serverId);
  }
}

/* ----- SOS ----- */
function openSos(tripId) {
  const trip = findTrip(tripId) ||
    Object.keys(panelTrips).map(function (k) { return panelTrips[k]; })
      .find(function (t) { return t.id === tripId; });
  if (!trip) return;
  currentSosTripId = tripId;
  const contact = loadJSON(LS_SOS_CONTACT, null) || {};
  const supportMsg = 'SOS Yaaden — trajet ' + trip.from + ' → ' + trip.to + ' du ' +
    shortDate(trip.date) + ' à ' + trip.time + ' avec ' + trip.driver +
    '. J’ai besoin d’aide.';
  document.getElementById('sos-body').innerHTML =
    '<img class="panel-illustration sos-illustration" src="assets/securite-sos.svg" ' +
    'alt="Illustration sécurité et SOS" loading="lazy">' +
    '<h2 id="sos-title">SOS — ' + esc(trip.from) + ' → ' + esc(trip.to) + '</h2>' +
    '<p class="sos-honest"><b>Yaaden ne contacte pas les secours à votre place</b> et ne peut pas ' +
    'intervenir directement. En cas de danger immédiat, appelez vous-même un proche ou les ' +
    'services d’urgence locaux. Les boutons ci-dessous vous aident à le faire vite.</p>' +
    '<label class="field"><span class="field-label">Numéro d’un proche à appeler (conservé sur ce téléphone uniquement)</span>' +
    '<input type="tel" id="sos-contact-phone" placeholder="Ex. : 620 12 34 56" maxlength="20" value="' +
    esc(contact.phone || '') + '"></label>' +
    '<div class="live-actions">' +
    '<button type="button" class="btn btn-outline btn-small" data-sos-action="save-contact">Enregistrer ce numéro</button>' +
    '<a class="btn btn-primary btn-small" id="sos-call" href="' +
    (contact.phone ? 'tel:' + esc(String(contact.phone).replace(/[^+0-9]/g, '')) : '#') +
    '"><svg class="ic"><use href="#i-phone"/></svg> Appeler mon proche</a></div>' +
    '<div class="live-actions">' +
    '<button type="button" class="btn btn-wa btn-small" data-sos-action="share-position">' +
    '<svg class="ic"><use href="#i-pin"/></svg> Partager ma position sur WhatsApp</button>' +
    '<a class="btn btn-wa btn-small" href="' + waLink(SUPPORT_WA, supportMsg) +
    '" target="_blank" rel="noopener"><svg class="ic"><use href="#i-wa"/></svg> Support Yaaden (+224 620 68 56 45)</a></div>' +
    '<div class="live-actions">' +
    '<button type="button" class="btn btn-danger btn-small" data-sos-action="toggle-report">Signaler un problème</button>' +
    '<button type="button" class="btn btn-outline btn-small" data-sos-action="close">Fermer</button></div>' +
    '<div id="sos-report-box" hidden>' +
    '<label class="field"><span class="field-label">Motif du signalement</span>' +
    '<input type="text" id="sos-report-reason" maxlength="120" placeholder="Ex. : conduite dangereuse, itinéraire anormal…"></label>' +
    '<button type="button" class="btn btn-danger btn-small" data-sos-action="send-report">Envoyer le signalement à l’équipe Yaaden</button>' +
    '</div>';
  document.getElementById('sos-panel').hidden = false;
  document.getElementById('sos-backdrop').hidden = false;
}
function closeSos() {
  document.getElementById('sos-panel').hidden = true;
  document.getElementById('sos-backdrop').hidden = true;
  currentSosTripId = null;
}
async function handleSosAction(btn) {
  const action = btn.dataset.sosAction;
  const trip = currentSosTripId ? findTrip(currentSosTripId) : null;
  if (action === 'close') { closeSos(); return; }
  if (action === 'save-contact') {
    const phone = document.getElementById('sos-contact-phone').value.trim();
    if (!phone) { toast('Indiquez le numéro de votre proche.'); return; }
    saveJSON(LS_SOS_CONTACT, { phone: phone });
    document.getElementById('sos-call').href = 'tel:' + phone.replace(/[^+0-9]/g, '');
    toast('Numéro enregistré sur ce téléphone.');
    return;
  }
  if (action === 'share-position') {
    if (!('geolocation' in navigator)) {
      toast('La géolocalisation n’est pas disponible sur cet appareil.');
      return;
    }
    btn.disabled = true;
    navigator.geolocation.getCurrentPosition(function (pos) {
      btn.disabled = false;
      const lat = pos.coords.latitude, lng = pos.coords.longitude;
      const text = 'Je suis en trajet Yaaden' + (trip ? ' (' + trip.from + ' → ' + trip.to + ')' : '') +
        ' et j’ai besoin d’aide. Ma position : ' + osmLink(lat, lng) +
        ' (' + fmtCoord(lat, lng) + ')';
      window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank');
    }, function () {
      btn.disabled = false;
      toast('Position refusée ou indisponible. Autorisez la localisation pour Yaaden, puis réessayez.');
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 });
    return;
  }
  if (action === 'toggle-report') {
    const box = document.getElementById('sos-report-box');
    if (box) box.hidden = !box.hidden;
    return;
  }
  if (action === 'send-report') {
    const reason = document.getElementById('sos-report-reason').value.trim();
    if (!reason) { toast('Indiquez le motif du signalement.'); return; }
    try {
      await ensureDevice();
      const res = await apiFetch('/reports', { method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reporter_id: deviceId(),
          ride_id: trip && trip.serverId ? trip.serverId : undefined,
          target_name: trip ? trip.driver : '', reason: reason, details: 'Signalement SOS' }) });
      if (res.data && res.data.ok) {
        toast('Signalement envoyé à l’équipe Yaaden. Merci.');
        document.getElementById('sos-report-box').hidden = true;
      } else {
        toast((res.data && res.data.error) || 'Signalement impossible pour le moment.');
      }
    } catch (e) { toast('Signalement impossible hors ligne.'); }
  }
}

/* ----- Page de suivi partagé (?suivi=<token>, lecture seule) ----- */
async function renderSuivi(token) {
  const box = document.getElementById('suivi-body');
  if (!box) return;
  try {
    const res = await apiFetch('/trip-status?share=' + encodeURIComponent(token));
    if (res.status !== 200 || !res.data || res.data.ok === false) {
      box.innerHTML = '<div class="empty"><strong>Lien de suivi invalide ou expiré</strong>' +
        '<p>Demandez à votre proche de vous envoyer un nouveau lien depuis l’application Yaaden.</p></div>';
      if (suiviTimer) { clearInterval(suiviTimer); suiviTimer = null; }
      return;
    }
    const d = res.data;
    const trip = { id: 'suivi', serverId: null, type: d.type || 'ville',
      from: d.from || '', to: d.to || '', meeting: d.meeting || '',
      meeting_lat: (d.meeting_lat === undefined ? null : d.meeting_lat),
      meeting_lng: (d.meeting_lng === undefined ? null : d.meeting_lng),
      dest_lat: (d.dest_lat === undefined ? null : d.dest_lat),
      dest_lng: (d.dest_lng === undefined ? null : d.dest_lng),
      driver: d.driver || 'Conducteur', trip_status: d.trip_status || 'idle' };
    const fakeLive = { alerts: d.alerts || {}, trip_status: d.trip_status };
    if (d.location) fakeLive.location = d.location;
    liveData['suivi'] = fakeLive;
    trip.serverId = 'suivi';
    let html = '<div class="live-presquile"><img src="assets/hero-conakry-nuit.svg" alt="Presqu’île de Conakry la nuit, itinéraire pointillé menthe" loading="lazy"></div>' +
      '<h1>Votre fil en direct</h1>' +
      '<p class="detail-route"><b>' + esc(trip.from) + ' → ' + esc(trip.to) + '</b>' +
      (trip.meeting ? '<br>Rendez-vous : ' + esc(trip.meeting) : '') + '</p>' +
      '<div class="arrival-status ' + (trip.trip_status === 'arrived' ? 'arrived'
        : trip.trip_status === 'arriving' ? 'arriving' : 'idle') + '">' +
      '<svg class="ic"><use href="#i-car"/></svg><span><b>' +
      esc(TRIP_STATUS_LABELS[trip.trip_status] || trip.trip_status) + '</b></span></div>' +
      alertsHTML(trip) +
      '<div class="yaaden-map" id="map-suivi" style="margin-top:14px"></div>' +
      estimateHTML(trip);
    if (d.location && validCoord(d.location.lat, d.location.lng)) {
      const ageMin = d.location.at
        ? Math.max(0, Math.round((Date.now() - new Date(d.location.at).getTime()) / 60000)) : null;
      html += '<p class="live-note">' + (d.location_stale || (ageMin !== null && ageMin >= 2)
        ? 'Position d’il y a ' + (ageMin === null ? 'quelques' : ageMin) + ' min — elle peut ne plus être à jour.'
        : 'Position récente du conducteur.') + '</p>';
    } else if (trip.trip_status !== 'finished') {
      html += '<p class="live-note">La position du conducteur n’est pas encore partagée.</p>';
    }
    html += '<p class="live-note">Page de suivi en lecture seule, partagée par le passager. ' +
      'Yaaden ne contacte pas les secours à votre place : en cas d’inquiétude, appelez votre proche ' +
      'ou le support Yaaden au <a href="tel:+224620685645">+224 620 68 56 45</a>.</p>';
    box.innerHTML = html;
    mountMap('map-suivi', tripMapPoints(trip, fakeLive));
    if (trip.trip_status === 'finished' && suiviTimer) {
      clearInterval(suiviTimer);
      suiviTimer = null;
    }
  } catch (e) {
    if (!box.innerHTML) {
      box.innerHTML = '<div class="empty"><strong>Suivi momentanément indisponible</strong>' +
        '<p>Vérifiez votre connexion, la page se met à jour automatiquement.</p></div>';
    }
  }
}
function startSuivi(token) {
  document.body.classList.add('suivi-mode');
  document.querySelectorAll('.screen').forEach(function (s) { s.classList.remove('active'); });
  document.getElementById('screen-suivi').classList.add('active');
  renderSuivi(token);
  suiviTimer = setInterval(function () {
    if (!document.hidden) renderSuivi(token);
  }, 15000);
}


/* ---------- Données : démo + serveur + publiés ---------- */
function allTrips() {
  const server = serverRides.map(mapServerRide);
  const serverIds = {};
  server.forEach(function (t) { serverIds[t.serverId] = true; });
  // Mes trajets du serveur (y compris annulés/passés pour « Mes trajets »).
  myServerTrips.forEach(function (r) {
    if (!serverIds[r.id]) {
      server.push(mapServerRide(r));
      serverIds[r.id] = true;
    }
  });
  // Copie locale de mes trajets : on ignore ceux déjà reçus du serveur.
  const mine = myTrips.filter(function (t) { return !t.serverId || !serverIds[t.serverId]; })
    .map(function (t) { return Object.assign({}, t, { type: t.type || 'inter', mine:true }); });
  return server.concat(mine).sort(function (a, b) {
    return (a.date + a.time).localeCompare(b.date + b.time);
  });
}
function findTrip(id) {
  return allTrips().find(function (t) { return t.id === id; }) || null;
}
function seatsLeft(trip) {
  // Trajet du serveur : le serveur connaît les places restantes (toutes
  // les réservations de tous les téléphones).
  if (typeof trip.seatsLeftServer === 'number') return trip.seatsLeftServer;
  const taken = bookings.filter(function (b) { return b.tripId === trip.id; })
    .reduce(function (sum, b) { return sum + b.seats; }, 0);
  return Math.max(0, trip.seats - taken);
}
function myBookingFor(tripId) {
  return bookings.find(function (b) { return b.tripId === tripId; }) || null;
}

/* ---------- Rendu : cartes trajet ---------- */
function optionPills(trip) {
  return (trip.options || []).map(function (o) {
    return '<span class="pill"><svg class="ic"><use href="#' + OPTION_ICONS[o] + '"/></svg>' + esc(OPTION_LABELS[o]) + '</span>';
  }).join('');
}
function tripCardHTML(trip) {
  const left = seatsLeft(trip);
  const low = left <= 1;
  const booked = myBookingFor(trip.id);
  return '<button type="button" class="trip-card' + (trip.mine ? ' mine' : '') + '" data-trip="' + esc(trip.id) + '">' +
    '<div class="trip-top">' +
      '<div><div class="trip-route">' + esc(trip.from) + ' <span class="arrow">→</span> ' + esc(trip.to) + '</div>' +
      '<div class="route-visual" aria-hidden="true"><span class="rv-dot"></span><span class="rv-line"><span class="rv-car"><svg class="ic"><use href="#i-car"/></svg></span></span><span class="rv-dot end"></span></div>' +
      '<div class="trip-date"><svg class="ic"><use href="#i-cal"/></svg>' + esc(shortDate(trip.date)) +
      ' · <svg class="ic"><use href="#i-clock"/></svg>' + esc(trip.time) + '</div></div>' +
      '<div class="trip-price"><b>' + esc(fmtGNF(trip.price)) + '</b><span>par place</span></div>' +
    '</div>' +
    '<div class="trip-meta">' +
      (trip.type === 'ville'
        ? '<span class="pill city"><svg class="ic"><use href="#i-pin"/></svg>En ville · Conakry</span>'
        : '<span class="pill"><svg class="ic"><use href="#i-car"/></svg>Entre villes</span>') +
      '<span class="pill seats' + (low ? ' low' : '') + '"><svg class="ic"><use href="#i-seat"/></svg>' +
        (left === 0 ? 'Complet' : left + (left > 1 ? ' places restantes' : ' place restante')) + '</span>' +
      (userPos && tripDistanceKm(trip) !== null ? '<span class="pill dist"><svg class="ic"><use href="#i-pin"/></svg>Départ ' + esc(fmtDist(tripDistanceKm(trip))) + '</span>' : '') +
      verifyBadgeHTML(driverVerification(trip)) +
      ratingPillHTML(trip) +
      arrivalBadgeHTML(trip) +
      (booked ? '<span class="booking-badge"><svg class="ic"><use href="#i-check"/></svg>Réservé : ' + booked.seats + ' place' + (booked.seats > 1 ? 's' : '') + '</span>' : '') +
      (trip.mine ? '<span class="pill"><svg class="ic"><use href="#i-car"/></svg>Mon trajet</span>' : '') +
      optionPills(trip) +
    '</div>' +
    '<div class="ticket-perfo" aria-hidden="true"></div>' +
    '<div class="trip-driver">' + avatarHTML(trip.driver) +
      '<div class="driver-info"><div class="driver-name">' + esc(trip.driver) + '</div>' +
      '<div class="driver-sub">' + esc(vehicleLabel(trip)) + '</div></div>' +
      '<svg class="ic chev"><use href="#i-chev"/></svg>' +
    '</div>' +
  '</button>';
}
/* Bandeau d'état au-dessus des résultats : hors ligne / erreur serveur.
   Explicite, jamais silencieux ; les trajets locaux restent affichés. */
function resultsStatusHTML() {
  if (resultsLoadState === 'offline') {
    return '<div class="results-status offline" role="status">' +
      '<img class="state-illustration" src="assets/hors-ligne.svg" ' +
      'alt="Illustration : pas de connexion internet" loading="lazy">' +
      '<span><b>Vous êtes hors ligne.</b> Voici les trajets déjà connus de ce ' +
      'téléphone ; ils seront actualisés dès le retour de la connexion.</span>' +
      '<button type="button" class="btn btn-outline btn-small" id="results-retry">Réessayer</button></div>';
  }
  if (resultsLoadState === 'error') {
    return '<div class="results-status error" role="status">' +
      '<img class="state-illustration" src="assets/hors-ligne.svg" ' +
      'alt="Illustration : connexion au serveur impossible" loading="lazy">' +
      '<span><b>Impossible de joindre Yaaden pour le moment.</b> Voici les ' +
      'trajets déjà connus de ce téléphone.</span>' +
      '<button type="button" class="btn btn-outline btn-small" id="results-retry">Réessayer</button></div>';
  }
  return '';
}
function renderResults(list, title) {
  const box = document.getElementById('results');
  if (!box) return;
  const titleEl = document.getElementById('results-title');
  if (titleEl) titleEl.textContent = title || 'Prochains départs';
  const countEl = document.getElementById('results-count');
  if (countEl) countEl.textContent = list.length ? list.length + ' trajet' + (list.length > 1 ? 's' : '') : '';
  const status = resultsStatusHTML();
  if (!list.length && resultsLoadState === 'loading') {
    box.innerHTML = '<div class="empty results-loading" role="status" aria-busy="true">' +
      '<strong>Chargement des trajets…</strong>' +
      '<p>Nous cherchons les prochains départs. Sur connexion faible, cela peut prendre quelques secondes.</p></div>';
    return;
  }
  if (!list.length) {
    const filtered = !!(lastSearch || verifiedOnly || resultsSort !== 'pertinence');
    box.innerHTML = status + '<div class="empty">' +
      '<img class="state-illustration" src="assets/etat-vide.svg" ' +
      'alt="Illustration : aucun trajet trouvé" loading="lazy">' +
      '<strong>' + (filtered ? 'Aucun trajet avec ces critères' : 'Aucun trajet pour le moment') + '</strong>' +
      '<p>' + (filtered
        ? 'Essayez une autre date, retirez le filtre « vérifiés uniquement », ou affichez tous les départs.'
        : 'Les trajets publiés par les conducteurs apparaîtront ici. Essayez une autre date, ou publiez votre propre trajet.') + '</p>' +
      (filtered
        ? '<button type="button" class="btn btn-outline btn-small" id="empty-clear">Afficher tous les départs</button> '
        : '') +
      '<button type="button" class="btn btn-navy btn-small" id="empty-publish">Publier un trajet</button></div>';
    const b = document.getElementById('empty-publish');
    if (b) b.addEventListener('click', function () { showScreen('publish'); });
    const clear = document.getElementById('empty-clear');
    if (clear) clear.addEventListener('click', function () {
      verifiedOnly = false;
      resultsSort = 'pertinence';
      const cb = document.getElementById('verified-only');
      if (cb) cb.checked = false;
      renderResultsFilters();
      showAll();
    });
  } else {
    box.innerHTML = status + list.map(tripCardHTML).join('');
  }
  const retry = document.getElementById('results-retry');
  if (retry) retry.addEventListener('click', function () {
    resultsLoadState = 'loading';
    refreshResults();
    refreshServer();
  });
}
function upcomingTrips(type) {
  const today = dateFromOffset(0);
  return allTrips().filter(function (t) {
    if (t.server && (t.status !== 'active' || t.date < today)) return false;
    if (t.driver_key && blockedKeys.indexOf(t.driver_key) !== -1) return false;
    return seatsLeft(t) > 0 && (!type || t.type === type);
  });
}
function ratingPillHTML(trip) {
  /* Note réelle uniquement : sans avis de passagers, rien ne s'affiche. */
  if (!trip.rating_count || trip.rating_avg === null || trip.rating_avg === undefined) return '';
  return '<span class="pill rating"><svg class="ic"><use href="#i-star"/></svg>' +
    esc(String(trip.rating_avg).replace('.', ',')) + ' (' + trip.rating_count + ' avis)</span>';
}
function vehicleLabel(trip) {
  if (trip.vehicle && (trip.vehicle.brand || trip.vehicle.model || trip.vehicle.color)) {
    return [trip.vehicle.brand, trip.vehicle.model, trip.vehicle.color].filter(Boolean).join(' ');
  }
  return trip.car;
}
/* Mes trajets publiés : copie locale + serveur (sans doublon). */
function publishedTrips() {
  const server = myServerTrips.map(mapServerRide);
  const serverIds = {};
  server.forEach(function (t) { serverIds[t.serverId] = true; });
  const mine = myTrips.filter(function (t) { return !t.serverId || !serverIds[t.serverId]; })
    .map(function (t) { return Object.assign({}, t, { type: t.type || 'inter', mine:true }); });
  return server.concat(mine).sort(function (a, b) {
    return (a.date + a.time).localeCompare(b.date + b.time);
  });
}
function typeTitle(type) {
  return type === 'ville' ? 'Prochains départs · En ville à Conakry' : 'Prochains départs · Entre villes';
}
/* Filtres actifs : conducteurs vérifiés, puis « Près de moi » (ou tri
   par distance), puis tri choisi dans #results-filters. Tout est
   appliqué côté client sur les résultats déjà chargés. */
function applyFilters(list) {
  let out = list;
  if (verifiedOnly) out = out.filter(function (t) { return driverVerification(t).status === 'verified'; });
  if (geoMode && userPos) {
    const near = nearbyTrips(out, searchType);
    out = near.length ? near : sortByDistance(out);
  } else if (userPos && resultsSort === 'pertinence') {
    out = sortByDistance(out);
  }
  if (resultsSort === 'prix') {
    out = out.slice().sort(function (a, b) {
      return (a.price - b.price) || (a.date + a.time).localeCompare(b.date + b.time);
    });
  } else if (resultsSort === 'heure') {
    out = out.slice().sort(function (a, b) {
      return (a.date + a.time).localeCompare(b.date + b.time);
    });
  } else if (resultsSort === 'places') {
    out = out.slice().sort(function (a, b) {
      return (seatsLeft(b) - seatsLeft(a)) || (a.date + a.time).localeCompare(b.date + b.time);
    });
  }
  return out;
}
/* Bandeau « voitures près de vous » au-dessus des résultats. */
function renderGeoBanner(list) {
  const b = document.getElementById('geo-banner');
  if (!b) return;
  if (!userPos) { b.hidden = true; return; }
  const near = nearbyTrips(list, searchType);
  if (geoMode) {
    b.hidden = false;
    b.innerHTML = near.length
      ? '<svg class="ic"><use href="#i-pin"/></svg><span><b>' + near.length + ' voiture' + (near.length > 1 ? 's' : '') + ' près de vous</b> — départ à moins de ' + GEO_RADIUS_KM[searchType] + ' km.</span>'
      : '<svg class="ic"><use href="#i-pin"/></svg><span><b>Aucune voiture à proximité.</b> Voici les prochains départs.</span>';
  } else if (near.length) {
    b.hidden = false;
    b.innerHTML = '<svg class="ic"><use href="#i-pin"/></svg><span><b>' + near.length + ' voiture' + (near.length > 1 ? 's' : '') + ' près de vous</b> dans ces résultats.</span>';
  } else {
    b.hidden = true;
  }
}
function renderSearchResults(list, title) {
  lastResultsBase = list.slice();
  lastResultsTitle = title || '';
  const filtered = applyFilters(list);
  if (geoMode && userPos && !lastSearch) title = 'Voitures près de vous';
  renderResults(filtered, title);
  renderGeoBanner(filtered);
}
/* Re-rend la liste de recherche selon la dernière recherche ou le type courant. */
function refreshResults() {
  if (lastSearch) {
    renderSearchResults(upcomingTrips(lastSearch.type).filter(function (t) {
      return t.from === lastSearch.from && t.to === lastSearch.to && (!lastSearch.date || t.date === lastSearch.date);
    }), lastSearch.from + ' → ' + lastSearch.to);
  } else {
    renderSearchResults(upcomingTrips(searchType), typeTitle(searchType));
  }
}
/* Bouton « Voitures près de moi » : demande la position, puis montre les départs proches. */
function toggleGeo() {
  const btn = document.getElementById('geo-btn');
  if (!btn) return;
  if (geoMode) {
    geoMode = false;
    btn.classList.remove('active');
    refreshResults();
    return;
  }
  if (!('geolocation' in navigator)) { toast('La géolocalisation n’est pas disponible sur cet appareil.'); return; }
  btn.classList.add('loading');
  navigator.geolocation.getCurrentPosition(function (pos) {
    userPos = { lat: pos.coords.latitude, lng: pos.coords.longitude };
    geoMode = true;
    btn.classList.remove('loading');
    btn.classList.add('active');
    lastSearch = null;
    refreshResults();
    document.getElementById('results').scrollIntoView({ behavior:'smooth', block:'start' });
  }, function () {
    btn.classList.remove('loading');
    toast('Impossible de vous localiser. Vérifiez que la localisation est autorisée pour Yaaden.');
  }, { enableHighAccuracy:false, timeout:8000, maximumAge:60000 });
}

/* ================= Phase 14 (variante D) =================
   Corridors populaires, filtres de résultats, publication progressive.
   Chaque bloc est optionnel : si le conteneur (#corridors,
   #results-filters, #publish-progress) est absent du HTML, le code
   ne fait rien et l'application fonctionne comme avant. */

/* ----- Corridors populaires numérotés -----
   Noms exacts des listes existantes : Kipé, Kaloum, Bambéto, Matoto
   (CONAKRY_PLACES) et Conakry, Kindia (CITIES). */
const CORRIDORS = [
  { num: '01', from: 'Kipé', to: 'Kaloum', type: 'ville',
    label: 'En ville · départs le matin', img: 'assets/corridor-1.svg' },
  { num: '02', from: 'Bambéto', to: 'Matoto', type: 'ville',
    label: 'En ville · heures de pointe', img: 'assets/corridor-2.svg' },
  { num: '03', from: 'Conakry', to: 'Kindia', type: 'inter',
    label: 'Entre villes · tôt le matin', img: 'assets/corridor-3.svg' }
];
function renderCorridors() {
  const box = document.getElementById('corridors');
  if (!box) return;
  box.innerHTML = CORRIDORS.map(function (c, i) {
    return '<button type="button" class="corridor-card" data-corridor="' + i + '" ' +
      'aria-label="Rechercher les trajets ' + esc(c.from) + ' vers ' + esc(c.to) + '">' +
      '<span class="corridor-num" aria-hidden="true">' + c.num + '</span>' +
      '<img class="corridor-illustration" src="' + c.img + '" loading="lazy" ' +
      'alt="Illustration du corridor ' + esc(c.from) + ' vers ' + esc(c.to) + '">' +
      '<span class="corridor-route">' + esc(c.from) +
      ' <span class="arrow" aria-hidden="true">→</span> ' + esc(c.to) + '</span>' +
      '<span class="corridor-label">' + esc(c.label) + '</span>' +
      '<svg class="ic chev" aria-hidden="true"><use href="#i-chev"/></svg></button>';
  }).join('');
  if (!box.dataset.bound) {
    box.dataset.bound = '1';
    box.addEventListener('click', function (e) {
      const btn = e.target.closest('[data-corridor]');
      if (!btn) return;
      const c = CORRIDORS[Number(btn.dataset.corridor)];
      if (c) openCorridor(c);
    });
  }
}
/* Clic corridor : pré-remplit la recherche (bon type ville/inter) et
   affiche les résultats, toutes dates confondues (comme les chips
   populaires existantes). */
function openCorridor(c) {
  const screen = document.getElementById('screen-search');
  if (screen && !screen.classList.contains('active')) showScreen('search');
  setSearchType(c.type);
  const fromEl = document.getElementById('from');
  const toEl = document.getElementById('to');
  const dateEl = document.getElementById('date');
  if (fromEl) fromEl.value = c.from;
  if (toEl) toEl.value = c.to;
  if (dateEl) dateEl.value = '';
  runSearch();
}

/* ----- Filtres des résultats (#results-filters) -----
   Tri prix croissant / heure de départ / places restantes et
   « vérifiés uniquement », appliqués côté client sur la dernière
   liste chargée, sans nouvel appel réseau. */
const RESULT_SORTS = [
  { id: 'pertinence', label: 'Pertinence' },
  { id: 'prix', label: 'Prix croissant' },
  { id: 'heure', label: 'Heure de départ' },
  { id: 'places', label: 'Places restantes' }
];
function renderResultsFilters() {
  const box = document.getElementById('results-filters');
  if (!box) return;
  if (!box.dataset.built) {
    box.dataset.built = '1';
    box.innerHTML = '<span class="results-filters-label" id="results-filters-label">Trier :</span>' +
      RESULT_SORTS.map(function (o) {
        return '<button type="button" class="filter-chip" data-result-sort="' + o.id + '">' +
          esc(o.label) + '</button>';
      }).join('') +
      '<button type="button" class="filter-chip filter-verified" data-result-verified="1" ' +
      'aria-pressed="false"><svg class="ic"><use href="#i-shield"/></svg> Vérifiés uniquement</button>';
    box.addEventListener('click', function (e) {
      const sortBtn = e.target.closest('[data-result-sort]');
      const verBtn = e.target.closest('[data-result-verified]');
      if (sortBtn) {
        resultsSort = sortBtn.dataset.resultSort;
      } else if (verBtn) {
        verifiedOnly = !verifiedOnly;
        const cb = document.getElementById('verified-only');
        if (cb) cb.checked = verifiedOnly;
      } else {
        return;
      }
      renderResultsFilters();
      if (lastResultsBase) renderSearchResults(lastResultsBase, lastResultsTitle);
      else refreshResults();
    });
  }
  box.querySelectorAll('[data-result-sort]').forEach(function (b) {
    const on = b.dataset.resultSort === resultsSort;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  const ver = box.querySelector('[data-result-verified]');
  if (ver) {
    ver.classList.toggle('active', verifiedOnly);
    ver.setAttribute('aria-pressed', verifiedOnly ? 'true' : 'false');
  }
}

/* ----- Publication progressive (#publish-progress) -----
   Choix documenté : implémentation minimale sûre. Les champs restent
   tous visibles et dans le même formulaire (ids et soumission finale
   inchangés, aucun risque de champ requis masqué ni de perte en
   revenant en arrière). L'indicateur regroupe visuellement les champs
   en 3 étapes, Précédent/Suivant naviguent par section avec
   validation claire à chaque étape. */
const PUBLISH_STEPS = [
  { title: 'Trajet', anchors: ['[data-pub-type]', '#pub-from', '#pub-to'] },
  { title: 'Date et prix', anchors: ['#pub-date', '#pub-time', '#pub-seats-val', '#pub-price'] },
  { title: 'Rendez-vous et options',
    anchors: ['#opt-clim', '#pub-meeting', '#pub-meeting-place', '#pub-use-position', '#pub-desc'] }
];
let publishStep = 0;
function publishStepContainers(stepIdx) {
  const seen = [];
  PUBLISH_STEPS[stepIdx].anchors.forEach(function (sel) {
    const el = document.querySelector(sel);
    if (!el) return;
    const box = el.closest('.field-row, .field, fieldset, .segmented, .geo-row') || el;
    if (seen.indexOf(box) === -1) seen.push(box);
  });
  return seen;
}
function validatePublishStep(stepIdx) {
  const val = function (id) {
    const el = document.getElementById(id);
    return el ? el.value : '';
  };
  if (stepIdx === 0) {
    if (!val('pub-from') || !val('pub-to')) return 'Choisissez le départ et l’arrivée.';
    if (val('pub-from') === val('pub-to')) {
      return 'Le départ et l’arrivée doivent être différents.';
    }
  } else if (stepIdx === 1) {
    if (!val('pub-date')) return 'Choisissez la date de départ.';
    if (!val('pub-time')) return 'Indiquez l’heure de départ.';
    const price = Number(val('pub-price'));
    if (!price || price < 10000) {
      return 'Indiquez un prix par place d’au moins 10 000 GNF.';
    }
  }
  return ''; /* étape 3 : rendez-vous et options facultatifs */
}
function renderPublishProgress() {
  const box = document.getElementById('publish-progress');
  if (!box) return;
  const total = PUBLISH_STEPS.length;
  box.innerHTML =
    '<ol class="publish-steps">' + PUBLISH_STEPS.map(function (st, i) {
      return '<li><button type="button" class="publish-step-btn' +
        (i === publishStep ? ' active' : '') + (i < publishStep ? ' done' : '') +
        '" data-publish-step-go="' + i + '"' +
        (i === publishStep ? ' aria-current="step"' : '') + '>' +
        '<span class="publish-step-num" aria-hidden="true">' + (i + 1) + '</span> ' +
        esc(st.title) + '</button></li>';
    }).join('') + '</ol>' +
    '<div class="publish-progress-bar" role="progressbar" aria-valuemin="1" ' +
    'aria-valuemax="' + total + '" aria-valuenow="' + (publishStep + 1) + '" ' +
    'aria-label="Étape ' + (publishStep + 1) + ' sur ' + total + ' : ' +
    esc(PUBLISH_STEPS[publishStep].title) + '">' +
    '<span class="publish-progress-fill" style="width:' +
    Math.round((publishStep + 1) / total * 100) + '%"></span></div>' +
    '<p class="publish-progress-note">Étape ' + (publishStep + 1) + ' sur ' + total +
    ' — ' + esc(PUBLISH_STEPS[publishStep].title) +
    '. Vous pouvez revenir en arrière sans perdre ce que vous avez saisi.</p>' +
    '<div class="publish-progress-nav">' +
    '<button type="button" class="btn btn-outline btn-small" data-publish-prev="1"' +
    (publishStep === 0 ? ' disabled' : '') + '><svg class="ic"><use href="#i-back"/></svg> Précédent</button>' +
    '<button type="button" class="btn btn-primary btn-small" data-publish-next="1">' +
    (publishStep === total - 1 ? 'Aller à la publication' : 'Suivant <svg class="ic"><use href="#i-chev"/></svg>') + '</button></div>';
  /* Surlignage visuel de la section courante (classe pour le CSS). */
  PUBLISH_STEPS.forEach(function (_, i) {
    publishStepContainers(i).forEach(function (el) {
      el.classList.toggle('publish-step-current', i === publishStep);
      el.dataset.publishStep = String(i + 1);
    });
  });
}
function goPublishStep(target, scroll) {
  target = Math.max(0, Math.min(PUBLISH_STEPS.length - 1, target));
  if (target > publishStep) {
    for (let i = publishStep; i < target; i++) {
      const err = validatePublishStep(i);
      if (err) { toast(err); publishStep = i; renderPublishProgress(); return false; }
    }
  }
  publishStep = target;
  renderPublishProgress();
  if (scroll) {
    const first = publishStepContainers(publishStep)[0];
    if (first) first.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  return true;
}
function initPublishProgress() {
  const box = document.getElementById('publish-progress');
  const form = document.getElementById('publish-form');
  if (!box || !form) return;
  renderPublishProgress();
  box.addEventListener('click', function (e) {
    if (e.target.closest('[data-publish-prev]')) { goPublishStep(publishStep - 1, true); return; }
    if (e.target.closest('[data-publish-next]')) {
      if (publishStep === PUBLISH_STEPS.length - 1) {
        const err = validatePublishStep(0) || validatePublishStep(1);
        if (err) { toast(err); return; }
        const submit = form.querySelector('button[type="submit"]');
        if (submit) submit.scrollIntoView({ behavior: 'smooth', block: 'center' });
        toast('Tout est prêt : vérifiez, puis touchez « Publier mon trajet ».');
        return;
      }
      goPublishStep(publishStep + 1, true);
      return;
    }
    const go = e.target.closest('[data-publish-step-go]');
    if (go) goPublishStep(Number(go.dataset.publishStepGo), true);
  });
  /* L'indicateur suit le champ touché, sans déplacer l'écran. */
  form.addEventListener('focusin', function (e) {
    for (let i = 0; i < PUBLISH_STEPS.length; i++) {
      const hit = PUBLISH_STEPS[i].anchors.some(function (sel) {
        const el = document.querySelector(sel);
        return el && (el === e.target || el.contains(e.target));
      });
      if (hit && i !== publishStep) { publishStep = i; renderPublishProgress(); }
      if (hit) break;
    }
  });
}

/* Branchements Phase 14 (appelé par init, tous optionnels). */
function initPhase14() {
  /* Illustration absente (fichier pas encore livré) : on la retire
     proprement au lieu d'afficher une image cassée. */
  document.addEventListener('error', function (e) {
    const t = e.target;
    if (t && t.tagName === 'IMG' &&
        /(state-illustration|panel-illustration|corridor-illustration)/.test(t.className || '')) {
      t.remove();
    }
  }, true);
  window.addEventListener('offline', function () {
    serverOnline = false;
    resultsLoadState = 'offline';
    refreshResults();
  });
  window.addEventListener('online', function () { refreshServer(); });
  renderCorridors();
  renderResultsFilters();
  initPublishProgress();
}

/* ---------- Recherche ---------- */
function runSearch() {
  const from = document.getElementById('from').value;
  const to = document.getElementById('to').value;
  const date = document.getElementById('date').value;
  lastSearch = { from: from, to: to, date: date, type: searchType };
  const list = upcomingTrips(searchType).filter(function (t) {
    return t.from === from && t.to === to && (!date || t.date === date) && seatsLeft(t) >= passengers;
  });
  renderSearchResults(list, from + ' → ' + to);
  document.getElementById('results').scrollIntoView({ behavior:'smooth', block:'start' });
}
function showAll() {
  lastSearch = null;
  renderSearchResults(upcomingTrips(searchType), typeTitle(searchType));
}
function renderPopularChips() {
  const gradients = [
    'linear-gradient(135deg,#14324D,#0B5E4B)',
    'linear-gradient(135deg,#00B894,#0B5E4B)',
    'linear-gradient(135deg,#1B6FA8,#14324D)',
    'linear-gradient(135deg,#5B4DBC,#14324D)',
    'linear-gradient(135deg,#0B5E4B,#14324D)'
  ];
  const popular = searchType === 'ville' ? [
    { from:'Kipé', to:'Kaloum', price:20000 },
    { from:'Bambéto', to:'Matoto', price:15000 },
    { from:'Cosa', to:'Kaloum', price:20000 },
    { from:'Hamdallaye', to:'Dixinn', price:10000 },
    { from:'Sonfonia', to:'Kaloum', price:25000 },
  ] : [
    { from:'Conakry', to:'Kindia', price:120000 },
    { from:'Conakry', to:'Labé', price:300000 },
    { from:'Conakry', to:'Mamou', price:220000 },
    { from:'Conakry', to:'Kankan', price:400000 },
    { from:'Conakry', to:'Boké', price:180000 },
  ];
  const chipsBox = document.getElementById('popular-chips');
  if (!chipsBox) return;
  chipsBox.innerHTML = popular.map(function (p, i) {
    return '<button type="button" class="chip pop-card" style="background:' + gradients[i % gradients.length] + '" data-from="' + p.from + '" data-to="' + p.to + '">' +
      '<span class="pop-route">' + p.from + ' → ' + p.to + '</span>' +
      '<span class="pop-price">dès ' + fmtGNF(p.price) + '</span></button>';
  }).join('');
}
/* Bascule Entre villes / En ville : change les listes de lieux + les résultats. */
function setSearchType(type) {
  searchType = type;
  document.querySelectorAll('[data-search-type]').forEach(function (b) {
    b.classList.toggle('active', b.dataset.searchType === type);
  });
  if (type === 'ville') {
    fillCitySelect(document.getElementById('from'), 'Kipé', CONAKRY_PLACES);
    fillCitySelect(document.getElementById('to'), 'Kaloum', CONAKRY_PLACES);
  } else {
    fillCitySelect(document.getElementById('from'), 'Conakry', CITIES);
    fillCitySelect(document.getElementById('to'), 'Kindia', CITIES);
  }
  lastSearch = null;
  renderPopularChips();
  renderSearchResults(upcomingTrips(type), typeTitle(type));
}
let pubMeeting = null; /* {lat, lng, label, source: 'lieu'|'gps'} */
function renderMeetingPicker(selectedName) {
  const select = document.getElementById('pub-meeting-place');
  if (!select) return;
  const places = pubType === 'ville' ? CONAKRY_PLACES : CITIES;
  const selected = selectedName && places.indexOf(selectedName) !== -1
    ? selectedName : document.getElementById('pub-from').value;
  select.innerHTML = places.map(function (c) {
    return '<option value="' + c + '"' + (c === selected ? ' selected' : '') + '>' + c + '</option>';
  }).join('') + '<option value="__gps">Ma position actuelle (GPS)</option>';
  const c = placeCoords(selected);
  pubMeeting = c ? { lat: c[0], lng: c[1], label: selected, source: 'lieu' } : null;
  updateMeetingNote();
}
function updateMeetingNote() {
  const note = document.getElementById('pub-meeting-coords');
  if (!note) return;
  note.textContent = pubMeeting
    ? (pubMeeting.source === 'gps'
      ? 'Point choisi : votre position actuelle (' + fmtCoord(pubMeeting.lat, pubMeeting.lng) + '). Les passagers verront ce point sur la carte.'
      : 'Point choisi : ' + pubMeeting.label + ' (coordonnées approximatives du lieu). Les passagers le verront sur la carte.')
    : 'Choisissez un lieu connu ou utilisez votre position.';
}
function setPubType(type) {
  pubType = type;
  document.querySelectorAll('[data-pub-type]').forEach(function (b) {
    b.classList.toggle('active', b.dataset.pubType === type);
  });
  if (type === 'ville') {
    fillCitySelect(document.getElementById('pub-from'), 'Kipé', CONAKRY_PLACES);
    fillCitySelect(document.getElementById('pub-to'), 'Kaloum', CONAKRY_PLACES);
    document.getElementById('pub-price').placeholder = '15 000';
  } else {
    fillCitySelect(document.getElementById('pub-from'), 'Conakry', CITIES);
    fillCitySelect(document.getElementById('pub-to'), 'Kindia', CITIES);
    document.getElementById('pub-price').placeholder = '120 000';
  }
  renderMeetingPicker(document.getElementById('pub-from').value);
}

/* ---------- Mes trajets ---------- */
/* Groupe d'affichage d'une réservation : en cours / à venir /
   terminées / annulées. Les onglets existants ne changent pas. */
function bookingGroup(booking, trip) {
  if ((booking && booking.status === 'cancelled') || trip.status === 'cancelled') {
    return 'annulees';
  }
  const st = effectiveStatus(trip);
  if (st === 'arriving' || st === 'arrived' || st === 'in_progress') return 'en-cours';
  if (st === 'finished' || trip.date < dateFromOffset(0)) return 'terminees';
  return 'a-venir';
}
const BOOKING_GROUPS = [
  { id: 'en-cours', label: 'En cours' },
  { id: 'a-venir', label: 'À venir' },
  { id: 'terminees', label: 'Terminées' },
  { id: 'annulees', label: 'Annulées' }
];
function renderMyTrips() {
  const box = document.getElementById('my-trips');
  const published = publishedTrips().filter(function (t) { return !t.server || t.status !== 'cancelled'; });
  document.getElementById('count-bookings').textContent = bookings.length || '';
  document.getElementById('count-published').textContent = published.length || '';
  const activeBookings = bookings.filter(function (b) {
    const t = findTrip(b.tripId);
    if (!t) return b.status !== 'cancelled';
    const g = bookingGroup(b, t);
    return g === 'a-venir' || g === 'en-cours';
  }).length;
  const tripsBadge = document.getElementById('trips-badge');
  if (tripsBadge) {
    tripsBadge.hidden = activeBookings === 0;
    tripsBadge.textContent = activeBookings > 99 ? '99+' : String(activeBookings);
  }

  if (currentTab === 'history') {
    box.innerHTML = historyHTML();
    if (historyBookings === null) loadHistory();
    return;
  }
  if (currentTab === 'bookings') {
    if (!bookings.length) {
      box.innerHTML = '<div class="empty"><strong>Aucune réservation pour le moment</strong>' +
        '<button type="button" class="btn btn-primary btn-small" id="empty-search">Rechercher un trajet</button></div>';
      document.getElementById('empty-search').addEventListener('click', function () { showScreen('search'); });
      return;
    }
    const bookingCards = bookings.map(function (b) {
      let trip = findTrip(b.tripId);
      if (!trip && b.rideSummary) {
        const r = b.rideSummary;
        trip = { id: b.tripId, serverId: r.id, server: true, type: r.type,
          from: r.from, to: r.to, date: r.date, time: r.time, price: r.price,
          seats: r.seats, seatsLeftServer: r.seats_left, driver: r.driver,
          driver_key: r.driver_key || '', rating_avg: null, rating_count: 0,
          car: r.car || '', phone: r.phone || '', options: [], meeting: r.meeting || '',
          meeting_lat: (r.meeting_lat === undefined ? null : r.meeting_lat),
          meeting_lng: (r.meeting_lng === undefined ? null : r.meeting_lng),
          dest_lat: (r.dest_lat === undefined ? null : r.dest_lat),
          dest_lng: (r.dest_lng === undefined ? null : r.dest_lng),
          desc: '', mine: false, verified: false, plate: r.plate || '',
          trip_status: r.trip_status || 'idle', status: r.status || 'active' };
      }
      if (!trip) return null;
      const group = bookingGroup(b, trip);
      const finished = trip.date < dateFromOffset(0) || trip.trip_status === 'arrived';
      const canRate = finished && b.serverBookingId &&
        ratedBookings.indexOf(b.serverBookingId) === -1;
      const rateHTML = canRate
        ? '<div class="rate-box" data-rate-box="' + esc(b.serverBookingId) + '">' +
          '<strong>Noter le conducteur</strong>' +
          '<div class="rate-stars">' + [1,2,3,4,5].map(function (n) {
            return '<button type="button" class="rate-star" data-rate-star="' + n +
              '" data-rate-booking="' + esc(b.serverBookingId) + '" aria-label="' + n + ' étoile(s)"><svg class="ic"><use href="#i-star"/></svg></button>';
          }).join('') + '</div>' +
          '<input type="text" class="rate-comment" maxlength="500" placeholder="Votre avis (facultatif)">' +
          '<button type="button" class="btn btn-primary btn-small" data-rate-send="' +
            esc(b.serverBookingId) + '">Envoyer mon avis</button></div>'
        : (finished && b.serverBookingId
          ? '<div class="booked-ok"><svg class="ic"><use href="#i-star"/></svg>Merci pour votre avis !</div>' : '');
      const msg = 'Bonjour ' + trip.driver + ' ! Je suis passager Yaaden pour le trajet ' +
        trip.from + ' → ' + trip.to + ' du ' + shortDate(trip.date) + ' à ' + trip.time +
        ' (' + b.seats + ' place' + (b.seats > 1 ? 's' : '') + ').';
      const statusLabel = { 'en-cours': 'En cours', 'a-venir': 'Confirmé', 'terminees': 'Terminé', 'annulees': 'Annulé' }[group] || group;
      const ticketCode = (liveData[trip.serverId] && liveData[trip.serverId].my_meeting_code) ||
        b.meeting_code || null;
      return { group: group, html: '<div class="booking-card booking-' + group + '">' +
        '<p class="ticket-status status-' + group + '">' + esc(statusLabel) + ' · ' +
        esc(shortDate(trip.date)) + ' ' + esc(trip.time) + '</p>' + tripCardHTML(trip) +
        (ticketCode && (group === 'a-venir' || group === 'en-cours')
          ? '<div class="ticket-code"><span>Code à dire au conducteur</span><strong>' +
            esc(ticketCode) + '</strong></div>' + yaaTipHTML('montrez ce code au conducteur avant de monter.')
          : '') +
        arrivalStatusHTML(trip) +
        (trip.server ? passengerPanelHTML(trip, b) : '') +
        (b.serverBookingId ? paymentBoxHTML(b, trip, 'passenger') : '') + rateHTML +
        '<div class="my-trip-actions">' +
          (trip.phone
            ? '<a class="btn btn-wa btn-small" href="' + waLink(trip.phone, msg) + '" target="_blank" rel="noopener"><svg class="ic"><use href="#i-wa"/></svg> WhatsApp</a>'
            : '') +
          (b.serverBookingId
            ? '<button type="button" class="btn btn-primary btn-small" data-msg-open="' + esc(b.serverBookingId) +
              '" data-msg-title="Messages — ' + esc(trip.driver) + '"><svg class="ic"><use href="#i-chat"/></svg> Messages</button>'
            : '') +
          (group === 'a-venir' || group === 'en-cours'
            ? '<button type="button" class="btn btn-danger btn-small" data-cancel-booking="' + esc(b.id) + '">Annuler</button>'
            : '') +
        '</div></div>' };
    }).filter(Boolean);
    box.innerHTML = BOOKING_GROUPS.map(function (g) {
      const cards = bookingCards.filter(function (c) { return c.group === g.id; });
      if (!cards.length) return '';
      return '<div class="booking-group" data-booking-group="' + g.id + '">' +
        '<div class="section-head booking-group-head"><h2>' + g.label +
        ' <span class="booking-group-count">(' + cards.length + ')</span></h2></div>' +
        cards.map(function (c) { return c.html; }).join('') + '</div>';
    }).join('');
  } else {
    if (!published.length) {
      box.innerHTML = '<div class="empty"><strong>Vous n\u2019avez publié aucun trajet</strong>' +
        '<button type="button" class="btn btn-primary btn-small" id="empty-publish2">Publier un trajet</button></div>';
      document.getElementById('empty-publish2').addEventListener('click', function () { showScreen('publish'); });
      return;
    }
    box.innerHTML = published.map(function (t) {
      const reserved = t.seats - seatsLeft(t);
      const st = getTripStatus(t.id);
      const notifyMsg = 'Bonjour ! Je suis arrivé au point de rendez-vous pour le trajet Yaaden ' +
        t.from + ' → ' + t.to + ' du ' + shortDate(t.date) + ' à ' + t.time + '.';
      const driverPanel = (t.server && reserved > 0) ? driverPanelHTML(t) : '';
      return '<div>' + tripCardHTML(t) + driverPanel +
        (driverPanel ? '' : st === 'arrived'
          ? '<div class="arrival-status arrived"><svg class="ic"><use href="#i-pin"/></svg><span><b>Vous avez signalé : je suis arrivé.</b> Vos passagers le voient.</span> <button type="button" class="link-btn" data-arrival-clear="' + esc(t.id) + '">Annuler</button></div>'
          : st === 'arriving'
          ? '<div class="arrival-status arriving"><svg class="ic"><use href="#i-car"/></svg><span><b>Vous avez signalé : j’arrive.</b> Vos passagers le voient.</span> <button type="button" class="link-btn" data-arrival-clear="' + esc(t.id) + '">Annuler</button></div>'
          : '') +
        '<div class="my-trip-actions">' +
          '<span class="booking-badge" style="align-self:center">' + reserved + ' place' + (reserved > 1 ? 's' : '') + ' réservée' + (reserved > 1 ? 's' : '') + '</span>' +
          (driverPanel ? '' :
          '<button type="button" class="btn btn-outline btn-small" data-arrival="arriving" data-arrival-trip="' + esc(t.id) + '">J’arrive</button>' +
          '<button type="button" class="btn btn-primary btn-small" data-arrival="arrived" data-arrival-trip="' + esc(t.id) + '">Je suis arrivé</button>') +
        '</div>' +
        (t.server
          ? '<div class="my-trip-actions"><button type="button" class="btn btn-primary btn-small" data-passengers="' +
            esc(t.serverId) + '" data-passengers-title="Passagers — ' + esc(t.from) + ' → ' + esc(t.to) +
            '"><svg class="ic"><use href="#i-seat"/></svg> Passagers, messages et paiements</button></div>'
          : '') +
        '<div class="my-trip-actions">' +
          '<a class="btn btn-wa btn-small" href="https://wa.me/?text=' + encodeURIComponent(notifyMsg) + '" target="_blank" rel="noopener"><svg class="ic"><use href="#i-wa"/></svg> Prévenir les passagers</a>' +
          '<button type="button" class="btn btn-danger btn-small" data-cancel-trip="' + esc(t.id) + '">Supprimer le trajet</button>' +
        '</div></div>';
    }).join('');
  }
  attachLivePanels(box);
  box.querySelectorAll('.live-panel').forEach(function (el) {
    if (el.dataset.liveKind.indexOf('passenger') === 0) {
      const t = panelTrips[el.id];
      if (t) mountMap('map-' + el.id, tripMapPoints(t, liveData[t.serverId]));
    }
  });
}

/* ---------- Fiche détail + réservation ---------- */
function openDetail(id) {
  const trip = findTrip(id);
  if (!trip) return;
  currentDetailId = id;
  const left = seatsLeft(trip);
  detailSeats = Math.max(1, Math.min(passengers, left || 1));
  renderDetail();
  document.getElementById('detail-sheet').hidden = false;
  document.getElementById('sheet-backdrop').hidden = false;
  document.body.style.overflow = 'hidden';
  refreshServer(); /* statut d'arrivée et places à jour */
}
/* Plaque partiellement masquée avant réservation : on garde le début
   et la fin pour reconnaître le véhicule, sans exposer le numéro
   complet à tous les visiteurs. */
function maskPlate(plate) {
  const clean = String(plate || '').trim();
  if (!clean) return 'Non précisée';
  const compact = clean.replace(/\s+/g, '');
  if (compact.length <= 4) return compact.slice(0, 1) + '•••';
  return compact.slice(0, 2) + '•••' + compact.slice(-2);
}
function renderDetail() {
  const trip = findTrip(currentDetailId);
  if (!trip) return;
  const left = seatsLeft(trip);
  const booked = myBookingFor(trip.id);
  const total = trip.price * detailSeats;
  const msg = 'Bonjour ' + trip.driver + ' ! Je suis intéressé par votre trajet Yaaden ' +
    trip.from + ' → ' + trip.to + ' du ' + shortDate(trip.date) + ' à ' + trip.time + '.';
  const v = driverVerification(trip);
  let html = '<h2 id="detail-title">' + esc(trip.from) + ' → ' + esc(trip.to) + '</h2>' +
    '<div class="route-visual detail-fil" aria-hidden="true"><span class="rv-dot"></span><span class="rv-line"><span class="rv-car"><svg class="ic"><use href="#i-car"/></svg></span></span><span class="rv-dot end"></span></div>' +
    '<p class="detail-route"><b>' + esc(prettyDate(trip.date)) + '</b> · départ à <b>' + esc(trip.time) + '</b></p>' +
    verifyLineHTML(v, trip) + insuranceLineHTML(trip) +
    '<div class="detail-driver">' + avatarHTML(trip.driver) +
      '<div class="driver-info"><div class="driver-name">' + esc(trip.driver) + '</div>' +
      '<div class="driver-sub">' + esc(vehicleLabel(trip)) + '</div></div>' +
      (trip.phone
        ? '<a class="btn btn-wa btn-small" href="' + waLink(trip.phone, msg) + '" target="_blank" rel="noopener"><svg class="ic"><use href="#i-wa"/></svg> WhatsApp</a>'
        : '<span class="driver-sub" style="max-width:130px;text-align:right">Contact WhatsApp après réservation</span>') +
    '</div>' +
    '<div class="detail-grid">' +
      '<div class="detail-cell"><div class="lbl">Prix par place</div><div class="val">' + esc(fmtGNF(trip.price)) + '</div></div>' +
      '<div class="detail-cell"><div class="lbl">Places restantes</div><div class="val">' + left + ' / ' + trip.seats + '</div></div>' +
      '<div class="detail-cell"><div class="lbl">Rendez-vous</div><div class="val" style="font-size:.92rem">' + esc(trip.meeting || 'À convenir') + '</div></div>' +
      '<div class="detail-cell"><div class="lbl">Paiement</div><div class="val" style="font-size:.92rem">Espèces ou Orange Money</div></div>' +
      '<div class="detail-cell wide"><div class="lbl">Plaque d\u2019immatriculation</div><div class="val plate-val">' +
        esc((booked || trip.mine) ? (v.plate || 'Non précisée') : maskPlate(v.plate)) + '</div>' +
        ((booked || trip.mine) || !v.plate ? ''
          : '<div class="plate-note">Partiellement masquée avant réservation ; vérifiez la plaque complète avec le conducteur au rendez-vous.</div>') +
      '</div>' +
    '</div>' +
    '<div class="trip-meta" style="margin:0 0 16px">' + optionPills(trip) + '</div>' +
    '<div class="yaaden-map" id="detail-map"></div>' + estimateHTML(trip);
  if (trip.desc) html += '<p class="detail-desc">' + esc(trip.desc) + '</p>';
  if (trip.rating_count && trip.rating_avg !== null && trip.rating_avg !== undefined) {
    html += '<div class="detail-rating"><svg class="ic"><use href="#i-star"/></svg><b>' +
      esc(String(trip.rating_avg).replace('.', ',')) + ' / 5</b> · ' + trip.rating_count +
      ' avis de passagers</div><div id="detail-reviews"></div>';
  }
  if (!trip.mine && trip.server) {
    html += '<div class="detail-safety">' +
      '<button type="button" class="btn btn-outline btn-small" id="detail-report">Signaler</button>' +
      (trip.driver_key
        ? '<button type="button" class="btn btn-outline btn-small" id="detail-block">Bloquer le conducteur</button>'
        : '') +
      '</div>' +
      '<div id="report-box" hidden>' +
      '<label class="field"><span class="field-label">Motif du signalement</span>' +
      '<input type="text" id="report-reason" maxlength="120" placeholder="Ex. : conduite dangereuse, prix différent…"></label>' +
      '<label class="field"><span class="field-label">Détails (facultatif)</span>' +
      '<textarea id="report-details" rows="2" maxlength="1000"></textarea></label>' +
      '<button type="button" class="btn btn-danger btn-small" id="report-send">Envoyer le signalement</button>' +
      '</div>';
  }
  html += '<div class="live-actions"><button type="button" class="btn btn-outline btn-small" data-fav-toggle="1" ' +
    'data-fav-from="' + esc(trip.from) + '" data-fav-to="' + esc(trip.to) +
    '" data-fav-type="' + esc(trip.type) + '">' +
    '<svg class="ic"><use href="#i-star"/></svg> ' + (isFavorite(trip.from, trip.to, trip.type)
      ? 'Retirer des favoris' : 'Ajouter aux favoris') + '</button></div>';
  if (trip.mine) {
    html += '<div class="booked-ok"><svg class="ic"><use href="#i-car"/></svg>C\u2019est votre trajet publié.</div>';
  } else if (booked) {
    html += '<div class="booked-ok"><img class="panel-illustration" src="assets/reservation-confirmee.svg" ' +
      'alt="Illustration : réservation confirmée" loading="lazy">' +
      '<svg class="ic"><use href="#i-check"/></svg>Vous avez réservé ' + booked.seats +
      ' place' + (booked.seats > 1 ? 's' : '') + ' sur ce trajet.</div>' +
      arrivalStatusHTML(trip) +
      (trip.server ? passengerPanelHTML(trip, booked, 'detail') : '') +
      (booked.serverBookingId ? paymentBoxHTML(booked, trip, 'passenger') : '') +
      '<div class="sheet-actions">' +
      (booked.serverBookingId
        ? '<button type="button" class="btn btn-primary" data-msg-open="' + esc(booked.serverBookingId) +
          '" data-msg-title="Messages — ' + esc(trip.driver) + '">Messages avec le conducteur</button>'
        : '') +
      '<button type="button" class="btn btn-danger" id="detail-cancel-booking">Annuler ma réservation</button></div>';
  } else if (left === 0) {
    html += '<div class="booked-ok" style="background:#FFF1F1;color:var(--danger)">Ce trajet est complet.</div>';
  } else {
    html += yaaTipHTML('le prix est par place, payé en espèces au conducteur. Après la réservation, vous recevrez un code à lui dire.') +
      '<div class="booking-box"><h3>Réserver mes places</h3>' +
      '<div class="booking-row"><span>Nombre de places</span>' +
      '<div class="stepper"><button type="button" class="step-btn" data-detail-step="-1">−</button>' +
      '<span class="step-val" id="detail-seats-val">' + detailSeats + '</span>' +
      '<button type="button" class="step-btn" data-detail-step="1">+</button></div></div>' +
      '<div class="total-line"><span>Total à payer au conducteur</span><span>' + esc(fmtGNF(total)) + '</span></div></div>' +
      '<div class="sheet-actions sticky-actions detail-reserve-sticky">' +
      '<button type="button" class="btn btn-primary btn-big" id="detail-book">' +
      '<svg class="ic"><use href="#i-check"/></svg> Réserver · Confirmer (' + esc(fmtGNF(total)) + ')</button>' +
      '<p class="form-note" style="margin:0"><svg class="ic"><use href="#i-money"/></svg> Aucun paiement en ligne : payez en espèces directement au conducteur — <b>Yaaden n’encaisse pas l’argent</b>. Vous déclarerez le paiement dans Mes trajets. En réservant, vous acceptez les <a href="cgu.html" target="_blank" rel="noopener">conditions d’utilisation</a> (annulation, responsabilités).</p></div>';
  }
  document.getElementById('detail-body').innerHTML = html;
  mountMap('detail-map', tripMapPoints(trip, liveData[trip.serverId]));
  const detailBody = document.getElementById('detail-body');
  attachLivePanels(detailBody);
  detailBody.querySelectorAll('.live-panel').forEach(function (el) {
    const t = panelTrips[el.id];
    if (t) mountMap('map-' + el.id, tripMapPoints(t, liveData[t.serverId]));
  });
  if (trip.rating_count && trip.rating_avg !== null && trip.rating_avg !== undefined && trip.driver_key) {
    apiFetch('/ratings?driver_key=' + encodeURIComponent(trip.driver_key))
      .then(function (res) {
        const box = document.getElementById('detail-reviews');
        if (!box || !res.data || !res.data.ok) return;
        box.innerHTML = (res.data.ratings || []).slice(0, 5).map(function (r) {
          return '<div class="review"><b>' + esc(r.first_name) + '</b> · ' +
            esc(r.stars) + ' / 5' + (r.comment ? '<p>' + esc(r.comment) + '</p>' : '') + '</div>';
        }).join('');
      }).catch(function () {});
  }
}
function closeDetail() {
  stopLivePolling('live-passenger-detail-');
  document.getElementById('detail-sheet').hidden = true;
  document.getElementById('sheet-backdrop').hidden = true;
  document.body.style.overflow = '';
  currentDetailId = null;
}
async function confirmBooking() {
  const trip = findTrip(currentDetailId);
  if (!trip) return;
  if (seatsLeft(trip) < detailSeats) { toast('Plus assez de places sur ce trajet.'); return; }
  if (trip.server) {
    // Réservation réelle : le conducteur doit pouvoir joindre le passager.
    if (!profile || !profile.name || !profile.phone) {
      closeDetail();
      showScreen('profile');
      toast('Complétez votre profil (nom + téléphone WhatsApp) avant de réserver.');
      return;
    }
    try {
      await ensureDevice();
      const res = await apiFetch('/bookings', { method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ride_id: trip.serverId, passenger_id: deviceId(),
          passenger_name: profile.name, passenger_phone: profile.phone, seats: detailSeats }) });
      if (!res.data || !res.data.ok) {
        toast(res.data && res.data.error ? res.data.error : 'Réservation impossible pour le moment.');
        return;
      }
      const code = res.data.meeting_code ||
        (res.data.booking && res.data.booking.meeting_code) || null;
      if (code) {
        const codes = loadJSON(LS_MEETING_CODES, {});
        codes[trip.serverId] = code;
        saveJSON(LS_MEETING_CODES, codes);
      }
      closeDetail();
      toast('Réservation confirmée : ' + detailSeats + ' place' + (detailSeats > 1 ? 's' : '') + ' — ' + trip.from + ' → ' + trip.to + ' !' +
        (code ? ' Votre code de rendez-vous : ' + code + ' (visible dans Mes trajets).' : ''));
      await refreshServer();
      return;
    } catch (e) {
      toast('Impossible de réserver hors ligne — vérifiez votre connexion.');
      return;
    }
  }
  bookings.push({ id:'b-' + Date.now(), tripId: trip.id, seats: detailSeats, at: new Date().toISOString() });
  saveJSON(LS_BOOKINGS, bookings);
  closeDetail();
  refreshResults();
  renderMyTrips();
  toast('Réservation confirmée : ' + detailSeats + ' place' + (detailSeats > 1 ? 's' : '') + ' — ' + trip.from + ' → ' + trip.to + ' !');
}
/* Annule une réservation (serveur si réelle, sinon locale). */
async function cancelBookingById(bookingId) {
  const b = bookings.find(function (x) { return x.id === bookingId; });
  if (!b) return;
  if (b.serverBookingId) {
    try {
      const res = await apiFetch('/bookings?id=' + encodeURIComponent(b.serverBookingId), { method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passenger_id: deviceId() }) });
      if (!res.data || !res.data.ok) {
        toast(res.data && res.data.error ? res.data.error : 'Annulation impossible pour le moment.');
        return;
      }
    } catch (e) {
      toast('Impossible d\u2019annuler hors ligne — vérifiez votre connexion.');
      return;
    }
    await refreshServer();
  } else {
    bookings = bookings.filter(function (x) { return x.id !== bookingId; });
    saveJSON(LS_BOOKINGS, bookings);
    renderMyTrips();
    refreshResults();
  }
  toast('Réservation annulée.');
}
/* Supprime un trajet publié (serveur si réel, sinon local). */
async function cancelTripById(tripId) {
  const trip = findTrip(tripId);
  if (trip && trip.server) {
    try {
      const res = await apiFetch('/rides?id=' + encodeURIComponent(trip.serverId), { method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ driver_id: deviceId() }) });
      if (!res.data || !res.data.ok) {
        toast(res.data && res.data.error ? res.data.error : 'Suppression impossible pour le moment.');
        return;
      }
    } catch (e) {
      toast('Impossible de supprimer hors ligne — vérifiez votre connexion.');
      return;
    }
    myTrips = myTrips.filter(function (t) { return t.serverId !== trip.serverId; });
    saveJSON(LS_TRIPS, myTrips);
    await refreshServer();
  } else {
    myTrips = myTrips.filter(function (t) { return t.id !== tripId; });
    bookings = bookings.filter(function (b) { return b.tripId !== tripId; });
    saveJSON(LS_TRIPS, myTrips);
    saveJSON(LS_BOOKINGS, bookings);
    renderMyTrips();
    refreshResults();
  }
  toast('Trajet supprimé.');
}

/* ---------- Assistante Yaa : aide instantanée + WhatsApp ---------- */
let chatHistory = loadJSON(LS_CHAT, []);
let chatOpen = false;
let yaaTimer = null;

function norm(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}
const YAA_FALLBACK = 'Je n\u2019ai pas la réponse pour le moment. Touchez le bouton vert ci-dessous pour parler à une personne sur WhatsApp.';
const YAA_KB = [
  { keys:['bonjour','salut','hello','coucou','bonsoir'], answer:'Bonjour ! Je suis Yaa, l\u2019assistante Yaaden. Posez-moi votre question : réservation, paiement, publication d\u2019un trajet… Je réponds tout de suite.' },
  { keys:['merci'], answer:'Avec plaisir ! Bon voyage avec Yaaden.' },
  { keys:['reserver','reservation','booker','prendre une place','prendre place','je veux aller'], answer:'Pour réserver : cherchez votre trajet, touchez sa carte, choisissez le nombre de places puis « Confirmer la réservation ». Vous retrouvez tout dans « Mes trajets », et vous pouvez écrire au conducteur sur WhatsApp.' },
  { keys:['publier','publie','proposer un trajet','offrir une place','jai une voiture','j ai une voiture'], answer:'Pour publier un trajet, votre identité doit d\u2019abord être vérifiée : allez dans « Profil », section « Vérification conducteur », et envoyez vos documents. Une fois vérifié, touchez « Publier » en bas de l\u2019écran, choisissez Entre villes ou En ville, puis indiquez départ, arrivée, date, heure, places et prix. Votre trajet est visible par tous les utilisateurs de Yaaden.' },
  { keys:['payer','paiement','paye','orange money','especes','cash','argent'], answer:'Le paiement se fait directement avec le conducteur, au moment du trajet : en espèces ou via Orange Money. Yaaden ne prend aucune commission pour le moment.' },
  { keys:['annuler','annulation','supprimer ma reservation','supprimer reservation'], answer:'Pour annuler : allez dans « Mes trajets », puis touchez « Annuler » à côté de votre réservation. Pensez à prévenir le conducteur sur WhatsApp.' },
  { keys:['prix','tarif','cout','combien','cher'], answer:'En ville à Conakry : 10 000 à 25 000 GNF par place, comme le taxi en commun — mais sans la longue attente au bord de la route. Entre villes, par exemple Conakry → Kindia dès 120 000 GNF.' },
  { keys:['en ville','conakry','quartier','heures de pointe','pointe','kipe','bambeto','kaloum','cosa','matoto','ratoma'], answer:'Oui, Yaaden couvre aussi Conakry ! Choisissez « En ville · Conakry » dans la recherche pour trouver des places entre quartiers : Kipé, Cosa, Bambéto, Kaloum… C\u2019est idéal aux heures de pointe, de 7h à 9h et de 17h à 19h.' },
  { keys:['entre villes','long trajet','voyage','kindia','labe','kankan','mamou','boke','voyager'], answer:'Pour les longs trajets, choisissez « Entre villes » : Conakry → Kindia, Labé, Kankan, Mamou, Boké et plus. Les conducteurs partent avec des places libres — réservez la vôtre.' },
  { keys:['contacter','joindre','parler au conducteur','numero','telephone conducteur','whatsapp conducteur'], answer:'Pour joindre un conducteur : réservez d\u2019abord votre place, puis le bouton WhatsApp apparaît sur la fiche du trajet et dans « Mes trajets ». Le numéro du conducteur n\u2019est partagé qu\u2019avec ses passagers réservés.' },
  { keys:['securite','sur','confiance','dangereux','risque','arnaque'], answer:'Regardez le badge « Vérifié », la note du conducteur et sa plaque, et échangez sur WhatsApp avant le départ. Sur la fiche d’un trajet, vous pouvez aussi signaler un problème à l’équipe Yaaden ou bloquer un conducteur : ses trajets ne s’afficheront plus. En cas de problème, écrivez à l’équipe sur WhatsApp avec le bouton vert ci-dessous.' },
  { keys:['verifi','verifier','identite','piece','permis','badge'], answer:'Pour devenir conducteur vérifié : allez dans « Profil », section « Vérification conducteur », puis envoyez la photo de votre pièce d\u2019identité et un selfie. L\u2019équipe Yaaden contrôle vos documents sous 24 h. Une fois vérifié, vous pouvez publier des trajets : ils affichent le badge « Vérifié », visible par tous. Côté passager, vous pouvez aussi filtrer la recherche sur « Conducteurs vérifiés ».' },
    { keys:['arrive','arrivee','ou est','pres de moi','a cote','geolocalisation','position','pret','code','suivi','sos','securite trajet'], answer:'Touchez « Voitures près de moi » sur l\u2019accueil pour les départs proches. Quand vous avez réservé, « Mes trajets » affiche votre code de rendez-vous à 4 chiffres (à montrer au conducteur), la carte et — si le conducteur active le partage — sa position en direct. Vous pouvez aussi partager votre trajet à un proche avec un lien temporaire révocable, et le bouton SOS pendant le trajet vous aide à appeler un proche ou le support Yaaden. Yaaden ne contacte pas les secours à votre place.' },
  { keys:['profil','compte','inscrire','inscription','creer un compte','donnees'], answer:'Remplissez votre profil dans l’onglet « Profil » (nom, téléphone WhatsApp, véhicule). Vous pouvez aussi vérifier votre numéro par SMS dans la section « Mon compte » : vos réservations vous suivent alors sur un autre téléphone. Ce n’est pas obligatoire pour réserver.' },
  { keys:['gratuit','commission','frais'], answer:'Yaaden est gratuit pour le moment : aucune commission sur vos trajets, le paiement va directement au conducteur.' },
  { keys:['bagage','valise','sac'], answer:'Regardez les options sur la carte du trajet : si « Bagages acceptés » est affiché, le conducteur a de la place pour vos bagages.' },
  { keys:['humain','personne','equipe','assistance','aide','quelquun'], answer:'Bien sûr : touchez le bouton vert « Parler à une personne sur WhatsApp » ci-dessous, l\u2019équipe Yaaden vous répond rapidement.' },
  { keys:['yaaden','cest quoi','comment ca marche','marche'], answer:'Yaaden, c\u2019est le covoiturage en Guinée : des conducteurs qui partent déjà dans votre direction partagent leurs places libres. Cherchez, réservez, payez au conducteur en espèces ou Orange Money.' }
];
function yaaAnswer(q) {
  const n = norm(q);
  let best = null, bestScore = 0;
  YAA_KB.forEach(function (entry) {
    let score = 0;
    entry.keys.forEach(function (k) { if (n.indexOf(k) !== -1) score++; });
    if (score > bestScore) { bestScore = score; best = entry; }
  });
  return best ? best.answer : YAA_FALLBACK;
}
const YAA_CHIPS = ['Comment réserver ?', 'Comment payer ?', 'Publier un trajet', 'Conducteurs vérifiés', 'Voitures près de moi', 'Parler à une personne'];
function yaaWelcome() {
  return 'Bonjour ! Je suis Yaa. Une question sur un trajet ou un paiement ? Je réponds tout de suite.';
}
function chatEl(id) { return document.getElementById(id); }
function saveChat() { saveJSON(LS_CHAT, chatHistory.slice(-30)); }
function renderChatMsg(role, text) {
  const box = chatEl('chat-messages');
  const div = document.createElement('div');
  div.className = 'msg ' + (role === 'user' ? 'msg-user' : 'msg-bot');
  div.textContent = text;
  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
}
function openChat() {
  chatOpen = true;
  chatEl('chat-panel').hidden = false;
  chatEl('chat-greeting').hidden = true;
  chatEl('chat-fab-dot').hidden = true;
  try { localStorage.setItem(LS_CHAT_SEEN, '1'); } catch (e) {}
  if (!chatHistory.length) {
    chatHistory.push({ role:'bot', text: yaaWelcome() });
    saveChat();
  }
  const box = chatEl('chat-messages');
  box.innerHTML = '';
  chatHistory.forEach(function (m) { renderChatMsg(m.role, m.text); });
}
function closeChat() {
  chatOpen = false;
  chatEl('chat-panel').hidden = true;
}
function toggleChat() { chatOpen ? closeChat() : openChat(); }
function yaaReply(q) {
  const box = chatEl('chat-messages');
  const t = document.createElement('div');
  t.className = 'msg msg-bot typing';
  t.innerHTML = '<i></i><i></i><i></i>';
  box.appendChild(t);
  box.scrollTop = box.scrollHeight;
  clearTimeout(yaaTimer);
  yaaTimer = setTimeout(function () {
    t.remove();
    const a = yaaAnswer(q);
    chatHistory.push({ role:'bot', text: a });
    saveChat();
    renderChatMsg('bot', a);
  }, 800);
}
function sendChat(text) {
  const q = (text || '').trim();
  if (!q) return;
  chatHistory.push({ role:'user', text: q });
  saveChat();
  renderChatMsg('user', q);
  yaaReply(q);
}
function renderChatChips() {
  chatEl('chat-chips').innerHTML = YAA_CHIPS.map(function (c) {
    return '<button type="button" class="chat-chip" data-chip="' + esc(c) + '">' + esc(c) + '</button>';
  }).join('');
}
/* Petite bulle d'invitation quelques secondes après la première visite. */
function scheduleGreeting() {
  let seen = null;
  try { seen = localStorage.getItem(LS_CHAT_SEEN); } catch (e) {}
  if (seen) return;
  setTimeout(function () {
    if (!chatOpen) chatEl('chat-greeting').hidden = false;
  }, 5000);
}

/* ---------- Navigation ---------- */
function showScreen(name, navKey) {
  if (name !== 'trips') {
    stopLivePolling('live-driver-');
    stopLivePolling('live-passenger-');
    if (sharingState.active) {
      stopSharing(true);
      toast('Partage de position arrêté (vous avez quitté l’écran Mes trajets).');
    }
  }
  document.querySelectorAll('.screen').forEach(function (s) { s.classList.remove('active'); });
  /* Navigation 5 entrées : Accueil et Rechercher ciblent toutes deux
     l'écran search (data-nav home/search) — une seule reste active. */
  const targetNav = navKey || (name === 'search' ? 'home' : name);
  document.querySelectorAll('.nav-btn').forEach(function (b) {
    const on = b.dataset.screen === name &&
      (!b.dataset.nav || b.dataset.nav === targetNav);
    b.classList.toggle('active', on);
    if (on) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  document.getElementById('screen-' + name).classList.add('active');
  if (name === 'trips') renderMyTrips();
  if (name === 'trips' || name === 'publish') refreshServer(); /* données à jour */
  window.scrollTo({ top: 0, behavior:'smooth' });
}

/* ---------- Compte téléphone + OTP (Lot 2) ---------- */
function renderAccount() {
  const box = document.getElementById('account-status');
  const form = document.getElementById('account-form');
  if (!box || !form) return;
  if (account && account.phone_verified_at) {
    form.hidden = true;
    box.innerHTML = '<div class="verify-status-box ok"><svg class="ic"><use href="#i-check"/></svg>' +
      '<div><strong>Téléphone vérifié</strong><span>' + esc(account.phone) +
      ' — vos réservations vous suivent sur vos téléphones.</span></div></div>' +
      '<button type="button" class="btn btn-outline btn-small" id="acct-logout" style="margin-top:10px">Se déconnecter</button>';
    const out = document.getElementById('acct-logout');
    if (out) out.addEventListener('click', async function () {
      try { await apiFetch('/accounts?action=logout', { method: 'POST' }); } catch (e) {}
      account = null;
      saveJSON(LS_ACCOUNT, null);
      try { localStorage.removeItem(LS_SESSION); } catch (e) {}
      renderAccount();
      toast('Vous êtes déconnecté.');
    });
  } else {
    form.hidden = false;
    box.innerHTML = '';
    const phoneInput = document.getElementById('acct-phone');
    if (phoneInput && !phoneInput.value && profile && profile.phone) {
      phoneInput.value = profile.phone;
    }
  }
}
async function requestOtp() {
  const phone = document.getElementById('acct-phone').value.trim();
  const note = document.getElementById('acct-note');
  if (!phone) { toast('Indiquez votre numéro de téléphone.'); return; }
  try {
    await ensureDevice();
    const res = await apiFetch('/accounts?action=request-otp', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: phone }) });
    if (res.status === 503) {
      note.textContent = 'Vérification par SMS bientôt disponible — vous pouvez continuer à utiliser Yaaden sans compte.';
      return;
    }
    if (!res.data || !res.data.ok) {
      note.textContent = (res.data && res.data.error) || 'Envoi impossible pour le moment.';
      return;
    }
    document.getElementById('acct-otp-row').hidden = false;
    note.textContent = 'Code envoyé par SMS — il est valable 10 minutes.';
    document.getElementById('acct-code').focus();
  } catch (e) {
    note.textContent = 'Impossible d’envoyer le code hors ligne — vérifiez votre connexion.';
  }
}
async function verifyOtp() {
  const phone = document.getElementById('acct-phone').value.trim();
  const code = document.getElementById('acct-code').value.trim();
  const note = document.getElementById('acct-note');
  if (!/^\d{6}$/.test(code)) { toast('Entrez le code à 6 chiffres reçu par SMS.'); return; }
  try {
    await ensureDevice();
    const res = await apiFetch('/accounts?action=verify-otp', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: phone, code: code, device_id: deviceId(),
        name: profile ? profile.name : '' }) });
    if (!res.data || !res.data.ok) {
      note.textContent = (res.data && res.data.error) || 'Code incorrect.';
      return;
    }
    try { localStorage.setItem(LS_SESSION, res.data.session_token); } catch (e) {}
    account = res.data.account;
    saveJSON(LS_ACCOUNT, account);
    renderAccount();
    toast('Téléphone vérifié — bienvenue !');
    refreshServer();
  } catch (e) {
    note.textContent = 'Vérification impossible hors ligne — vérifiez votre connexion.';
  }
}

/* ---------- Profil ---------- */
function fillProfileForm() {
  const avatar = document.getElementById('profile-avatar');
  if (profile && profile.name) {
    avatar.textContent = initials(profile.name);
    avatar.style.background = 'linear-gradient(135deg,' + avatarColor(profile.name) + ',' + avatarColor(profile.name + 'x') + ')';
    document.getElementById('prof-name').value = profile.name || '';
    document.getElementById('prof-phone').value = profile.phone || '';
    document.getElementById('prof-car').value = profile.car || '';
  } else {
    avatar.textContent = '?';
  }
}

/* ---------- Vérification conducteur : documents + WhatsApp ---------- */
function renderVerifyStatus() {
  const box = document.getElementById('verify-status');
  const form = document.getElementById('verify-form');
  if (!verification) {
    box.innerHTML = '';
    form.hidden = false;
    return;
  }
  form.hidden = true;
  const docLabels = { license: 'permis', registration: 'carte grise', insurance: 'assurance' };
  let alerts = '';
  const expired = (serverVerification && serverVerification.documents_expired) || [];
  const soon = (serverVerification && serverVerification.documents_expiring_soon) || [];
  if (expired.length) {
    alerts += '<div class="verify-status-box pending" style="margin-top:10px"><svg class="ic"><use href="#i-clock"/></svg><div><strong>Document expiré : ' +
      esc(expired.map(function (d) { return docLabels[d] || d; }).join(', ')) +
      '</strong><span>Publication bloquée jusqu’à renouvellement et nouvelle vérification.</span></div></div>';
  }
  soon.forEach(function (d) {
    alerts += '<div class="verify-status-box pending" style="margin-top:10px"><svg class="ic"><use href="#i-clock"/></svg><div><strong>' +
      esc(docLabels[d.document] || d.document) + ' : expiration dans ' + d.days + ' jour(s)</strong><span>Pensez à le renouveler.</span></div></div>';
  });
  const yaaDoc = document.getElementById('yaa-doc-tip');
  if (yaaDoc) {
    yaaDoc.innerHTML = (expired.length || soon.length)
      ? yaaTipHTML('un document arrive à expiration : renouvelez-le pour continuer à publier sans interruption.')
      : '';
  }
  if (verification.status === 'verified') {
    box.innerHTML = '<div class="verify-status-box ok"><svg class="ic"><use href="#i-shield"/></svg><div><strong>Identité vérifiée</strong><span>Vos trajets affichent le badge « Vérifié ». Plaque : ' + esc(verification.plate || '—') + '</span></div></div>' +
      alerts +
      '<button type="button" class="btn btn-outline btn-small" id="verify-edit" style="margin-top:10px">Mettre à jour mes documents</button>';
    const editV = document.getElementById('verify-edit');
    if (editV) editV.addEventListener('click', function () { form.hidden = false; box.innerHTML = ''; });
  } else {
    box.innerHTML = '<div class="verify-status-box pending"><svg class="ic"><use href="#i-clock"/></svg><div><strong>Demande envoyée — vérification en cours</strong><span>L\u2019équipe Yaaden contrôle vos documents sous 24 h. Plaque : ' + esc(verification.plate || '—') + '</span></div></div>' +
      '<button type="button" class="btn btn-outline btn-small" id="verify-edit" style="margin-top:10px">Modifier ma demande</button>';
    const edit = document.getElementById('verify-edit');
    if (edit) edit.addEventListener('click', function () { form.hidden = false; box.innerHTML = ''; });
  }
}
/* Réduit une photo (max 900 px, JPEG) pour la garder dans le téléphone. */
function fileToDataURL(file, cb) {
  const reader = new FileReader();
  reader.onload = function () {
    const img = new Image();
    img.onload = function () {
      const max = 900, scale = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      try { cb(c.toDataURL('image/jpeg', 0.75)); } catch (e) { cb(null); }
    };
    img.onerror = function () { cb(null); };
    img.src = reader.result;
  };
  reader.onerror = function () { cb(null); };
  reader.readAsDataURL(file);
}
function previewFile(input, previewId) {
  const f = input.files && input.files[0];
  const box = document.getElementById(previewId);
  if (!f) { box.innerHTML = ''; return; }
  fileToDataURL(f, function (data) {
    box.innerHTML = data ? '<img src="' + data + '" alt="Aperçu">' : '';
    input._data = data || null;
  });
}

/* ---------- Initialisation ---------- */
function fillCitySelect(select, selected, list) {
  const places = list || CITIES;
  select.innerHTML = places.map(function (c) {
    return '<option value="' + c + '"' + (c === selected ? ' selected' : '') + '>' + c + '</option>';
  }).join('');
}

/* ================= Lot 4 : notifications, messagerie, paiement espèces,
   favoris, historique ================= */
const LS_FAVORITES = 'yaaden_favorites_v1'; /* itinéraires favoris (local) */
let favorites = loadJSON(LS_FAVORITES, []);
let serverNotifications = [];
let unreadNotifications = 0;
let historyBookings = null; /* null = pas encore chargé */
let threadState = { bookingId: null, title: '', canSend: false };

const PAYMENT_LABELS = {
  unpaid: 'Non effectué',
  declared: 'Déclaré par le passager — en attente de confirmation du conducteur',
  confirmed: 'Confirmé par le conducteur',
  disputed: 'Contesté — parlez-en dans les messages ou contactez le support'
};

function paymentBoxHTML(booking, trip, role) {
  if (!booking || !booking.serverBookingId) return '';
  const p = booking.payment || {};
  const price = (p.price_per_seat_gnf !== null && p.price_per_seat_gnf !== undefined)
    ? p.price_per_seat_gnf : (trip ? trip.price : null);
  const seats = p.seats || booking.seats || 1;
  const total = (p.amount_gnf !== null && p.amount_gnf !== undefined)
    ? p.amount_gnf : (price !== null && price !== undefined ? price * seats : null);
  const status = p.status || 'unpaid';
  let actions = '';
  if (role === 'passenger' && (status === 'unpaid' || status === 'disputed')) {
    actions = '<button type="button" class="btn btn-primary btn-small" data-pay="declare" data-pay-booking="' +
      esc(booking.serverBookingId) + '">J’ai payé en espèces</button>';
  }
  if (role === 'driver' && status === 'declared') {
    actions = '<button type="button" class="btn btn-primary btn-small" data-pay="confirm" data-pay-booking="' +
      esc(booking.serverBookingId) + '">Confirmer le paiement reçu</button>' +
      '<button type="button" class="btn btn-danger btn-small" data-pay="dispute" data-pay-booking="' +
      esc(booking.serverBookingId) + '">Contester</button>';
  }
  if (role === 'passenger' && status === 'confirmed') {
    actions = '<button type="button" class="btn btn-outline btn-small" data-pay="dispute" data-pay-booking="' +
      esc(booking.serverBookingId) + '">Contester</button>';
  }
  return '<div class="payment-box" data-payment-box="' + esc(booking.serverBookingId) + '">' +
    '<strong><img class="panel-illustration" src="assets/paiement-especes.svg" ' +
    'alt="Illustration du paiement en espèces au conducteur" loading="lazy">' +
    '<svg class="ic"><use href="#i-money"/></svg> Paiement espèces</strong>' +
    (price !== null && price !== undefined
      ? '<p class="live-note">' + esc(fmtGNF(price)) + ' par place × ' + seats +
        ' place' + (seats > 1 ? 's' : '') + ' = <b>' + esc(fmtGNF(total)) + ' à payer au conducteur</b></p>'
      : '') +
    '<p class="live-note">État : <b>' + esc(PAYMENT_LABELS[status] || status) + '</b></p>' +
    '<p class="live-note">Yaaden n’encaisse pas l’argent : payez le conducteur directement, en espèces (ou Orange Money entre vous). Ici, vous déclarez seulement le paiement.</p>' +
    yaaTipHTML('payez en espèces à l’arrivée, puis touchez « J’ai payé » ici.') +
    (actions ? '<div class="live-actions">' + actions + '</div>' : '') +
    '</div>';
}

async function paymentTransition(bookingId, transition) {
  try {
    await ensureDevice();
    const res = await apiFetch('/bookings?action=payment', { method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ booking_id: bookingId, device_id: deviceId(),
        transition: transition }) });
    if (!res.data || !res.data.ok) {
      toast((res.data && res.data.error) || 'Mise à jour du paiement impossible.');
      return;
    }
    toast(transition === 'declare' ? 'Paiement déclaré — le conducteur doit le confirmer.'
      : transition === 'confirm' ? 'Paiement confirmé. Merci !'
      : 'Paiement contesté — le support peut vous aider sur WhatsApp.');
    await refreshServer();
    if (threadState.bookingId) { /* feuille passagers ouverte : la rafraîchir */ }
    const sheet = document.getElementById('thread-sheet');
    if (sheet && !sheet.hidden && threadState.passengersRideId) {
      openPassengers(threadState.passengersRideId, threadState.title);
    }
  } catch (e) {
    toast('Paiement impossible hors ligne — vérifiez votre connexion.');
  }
}

/* ---------- Centre de notifications ---------- */
function renderBell() {
  const badge = document.getElementById('bell-badge');
  if (!badge) return;
  badge.hidden = unreadNotifications <= 0;
  badge.textContent = unreadNotifications > 99 ? '99+' : String(unreadNotifications);
}

async function fetchNotifications() {
  try {
    await ensureDevice();
    const res = await apiFetch('/notifications?device_id=' +
      encodeURIComponent(deviceId()));
    if (res.status === 200 && res.data && res.data.ok) {
      serverNotifications = res.data.notifications || [];
      unreadNotifications = res.data.unread_count || 0;
      renderBell();
      renderNotifications();
      return true;
    }
  } catch (e) { /* hors ligne : le centre garde le dernier état connu */ }
  return false;
}

/* Type de notification -> icône distincte. Le champ type du serveur
   est utilisé s'il existe, sinon on déduit du titre/texte. */
function notificationKind(n) {
  const hay = norm((n.type || '') + ' ' + (n.title || '') + ' ' + (n.body || ''));
  if (/annul|cancel/.test(hay)) return { id: 'annulation', icon: 'i-x' };
  if (/paiement|paye|especes|payment/.test(hay)) return { id: 'paiement', icon: 'i-money' };
  if (/message|ecrit|repondu/.test(hay)) return { id: 'message', icon: 'i-chat' };
  if (/document|verifi|permis|assurance|expir/.test(hay)) {
    return { id: 'document', icon: 'i-shield' };
  }
  if (/arriv|en route|approche|parti|demarre|termine/.test(hay)) {
    return { id: 'trajet', icon: 'i-car' };
  }
  if (/reserv|place|booking|confirme/.test(hay)) {
    return { id: 'reservation', icon: 'i-ticket' };
  }
  return { id: 'info', icon: 'i-bell' };
}
/* Temps relatif lisible (« il y a 1 h ») au lieu de l'horodatage brut. */
function relativeTimeFR(iso) {
  const t = new Date(iso).getTime();
  if (!isFinite(t)) return '';
  const diffMin = Math.round((Date.now() - t) / 60000);
  if (diffMin < 1) return 'à l’instant';
  if (diffMin < 60) return 'il y a ' + diffMin + ' min';
  const h = Math.floor(diffMin / 60);
  if (h < 24) return 'il y a ' + h + ' h';
  const d = Math.floor(h / 24);
  if (d === 1) return 'hier';
  if (d < 7) return 'il y a ' + d + ' jours';
  return new Date(iso).toLocaleDateString('fr-FR',
    { day: 'numeric', month: 'short', year: 'numeric' });
}
function renderNotifications() {
  const box = document.getElementById('notif-list');
  if (!box) return;
  if (!serverNotifications.length) {
    box.innerHTML = '<div class="empty"><strong>Aucune notification</strong>' +
      '<p>Les confirmations de réservation, l’arrivée du conducteur et les nouveaux messages apparaîtront ici.</p></div>';
    return;
  }
  box.innerHTML = serverNotifications.map(function (n) {
    const kind = notificationKind(n);
    const when = n.created_at ? relativeTimeFR(n.created_at) : '';
    const whenFull = n.created_at
      ? new Date(n.created_at).toLocaleString('fr-FR') : '';
    return '<button type="button" class="notif-item notif-type-' + kind.id +
      (n.read_at ? '' : ' unread') +
      '" data-notif-id="' + esc(n.id) + '">' +
      '<span class="notif-icon" aria-hidden="true"><svg class="ic"><use href="#' +
      kind.icon + '"/></svg></span>' +
      '<span class="notif-dot" aria-hidden="true"></span>' +
      '<span class="notif-text"><strong>' + esc(n.title) + '</strong>' +
      (n.body ? '<span>' + esc(n.body) + '</span>' : '') +
      '<small title="' + esc(whenFull) + '">' + esc(when) +
      (n.read_at ? '' : ' · non lu') + '</small></span></button>';
  }).join('');
}

async function markNotificationRead(id) {
  try {
    const res = await apiFetch('/notifications?action=mark_read', { method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(id
        ? { device_id: deviceId(), id: id } : { device_id: deviceId() }) });
    if (res.data && res.data.ok) {
      const now = new Date().toISOString();
      serverNotifications.forEach(function (n) {
        if (!id || n.id === id) n.read_at = n.read_at || now;
      });
      unreadNotifications = res.data.unread_count || 0;
      renderBell();
      renderNotifications();
    }
  } catch (e) { /* silencieux */ }
}

/* ---------- Web Push : abonnement sur action explicite uniquement ---------- */
function pushSupport() {
  const ua = navigator.userAgent || '';
  const isIOS = /iPhone|iPad|iPod/.test(ua);
  const standalone = (window.matchMedia &&
    window.matchMedia('(display-mode: standalone)').matches) ||
    navigator.standalone === true;
  const supported = 'serviceWorker' in navigator && 'PushManager' in window &&
    'Notification' in window;
  return { isIOS: isIOS, standalone: standalone, supported: supported,
    permission: ('Notification' in window) ? Notification.permission : 'unsupported' };
}

async function currentPushSubscription() {
  try {
    if (!('serviceWorker' in navigator)) return null;
    const reg = await navigator.serviceWorker.ready;
    if (!reg.pushManager) return null;
    return await reg.pushManager.getSubscription();
  } catch (e) { return null; }
}

async function renderPushStatus() {
  const box = document.getElementById('push-status');
  if (!box) return;
  const s = pushSupport();
  let html = '';
  if (!s.supported) {
    html = '<p class="live-note">Les notifications push ne sont pas disponibles dans ce navigateur. ' +
      'Le centre de notifications ci-dessous reste à jour à chaque ouverture de Yaaden.</p>';
    if (s.isIOS && !s.standalone) {
      html += '<p class="live-note"><b>Sur iPhone/iPad :</b> ajoutez d’abord Yaaden à l’écran d’accueil ' +
        '(Partager → « Sur l’écran d’accueil », iOS 16.4 ou plus), puis rouvrez Yaaden depuis cette icône ' +
        'pour activer les notifications. Dans Safari seul, Apple ne les autorise pas.</p>';
    }
  } else if (s.permission === 'denied') {
    html = '<p class="live-note">Les notifications sont <b>bloquées</b> pour Yaaden dans les réglages de ce téléphone. ' +
      'Autorisez-les dans les réglages du navigateur, puis revenez ici. En attendant, le centre ci-dessous fonctionne.</p>';
  } else {
    const sub = await currentPushSubscription();
    if (sub) {
      html = '<p class="live-note"><b>Activées sur ce téléphone</b> Vous serez prévenu même quand Yaaden est fermé ' +
        '(réservation, conducteur qui arrive, nouveau message).</p>' +
        '<div class="live-actions"><button type="button" class="btn btn-outline btn-small" id="push-off">Désactiver sur ce téléphone</button></div>';
    } else {
      html = '<p class="live-note">Recevez une alerte même quand Yaaden est fermé : réservation confirmée ou annulée, ' +
        'conducteur en approche ou arrivé, nouveau message, document bientôt expiré. ' +
        'Activation uniquement si vous touchez le bouton — rien n’est envoyé sans votre accord.</p>' +
        (s.isIOS && !s.standalone
          ? '<p class="live-note"><b>Sur iPhone/iPad :</b> les notifications ne marchent que si Yaaden est installé sur l’écran d’accueil (iOS 16.4+). Dans Safari, l’activation peut échouer.</p>'
          : '') +
        '<div class="live-actions"><button type="button" class="btn btn-primary btn-small" id="push-on">Activer les notifications</button></div>';
    }
  }
  box.innerHTML = html;
  const on = document.getElementById('push-on');
  if (on) on.addEventListener('click', enablePush);
  const off = document.getElementById('push-off');
  if (off) off.addEventListener('click', disablePush);
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - base64String.length % 4) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function enablePush() {
  const s = pushSupport();
  if (!s.supported) { renderPushStatus(); return; }
  try {
    /* Permission demandée uniquement sur ce geste explicite. */
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      toast('Notifications refusées — le centre de notifications reste disponible.');
      renderPushStatus();
      return;
    }
    const cfg = await apiFetch('/notifications?config=1');
    const key = cfg.data && cfg.data.vapid_public_key;
    if (!key) {
      toast('Notifications push bientôt disponibles — le centre ci-dessous fonctionne déjà.');
      return;
    }
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(key)
      });
    }
    await ensureDevice();
    const res = await apiFetch('/notifications?action=subscribe', { method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device_id: deviceId(),
        subscription: sub.toJSON ? sub.toJSON() : sub }) });
    if (!res.data || !res.data.ok) {
      toast((res.data && res.data.error) || 'Activation impossible pour le moment.');
      return;
    }
    toast('Notifications activées sur ce téléphone');
    renderPushStatus();
  } catch (e) {
    toast('Activation impossible sur cet appareil — le centre de notifications reste disponible.');
    renderPushStatus();
  }
}

async function disablePush() {
  try {
    const sub = await currentPushSubscription();
    if (sub) {
      await apiFetch('/notifications?action=unsubscribe', { method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ device_id: deviceId(), endpoint: sub.endpoint }) })
        .catch(function () {});
      await sub.unsubscribe();
    }
    toast('Notifications désactivées sur ce téléphone.');
  } catch (e) {
    toast('Désactivation impossible pour le moment.');
  }
  renderPushStatus();
}

/* ---------- Messagerie par réservation ---------- */
function openThreadSheet() {
  document.getElementById('thread-sheet').hidden = false;
  document.getElementById('thread-backdrop').hidden = false;
  document.body.style.overflow = 'hidden';
}
function closeThreadSheet() {
  document.getElementById('thread-sheet').hidden = true;
  document.getElementById('thread-backdrop').hidden = true;
  document.body.style.overflow = '';
  threadState = { bookingId: null, title: '', canSend: false };
}

async function openThread(bookingId, title) {
  threadState = { bookingId: bookingId, title: title || 'Messages', canSend: false };
  openThreadSheet();
  const body = document.getElementById('thread-body');
  body.innerHTML = '<h2 id="thread-title">' + esc(threadState.title) + '</h2>' +
    '<p class="live-note">Chargement des messages…</p>';
  try {
    await ensureDevice();
    const res = await apiFetch('/messages?booking_id=' +
      encodeURIComponent(bookingId) + '&device_id=' +
      encodeURIComponent(deviceId()));
    if (!res.data || !res.data.ok) {
      body.innerHTML = '<h2 id="thread-title">' + esc(threadState.title) + '</h2>' +
        '<p class="live-note">' + esc((res.data && res.data.error) ||
          'Messages indisponibles pour le moment.') + '</p>';
      return;
    }
    threadState.canSend = !!res.data.can_send;
    renderThread(res.data.messages || []);
  } catch (e) {
    body.innerHTML = '<h2 id="thread-title">' + esc(threadState.title) + '</h2>' +
      '<p class="live-note">Messages indisponibles hors ligne.</p>';
  }
}

function renderThread(messages) {
  const body = document.getElementById('thread-body');
  const list = messages.length ? messages.map(function (m) {
    const when = m.created_at
      ? new Date(m.created_at).toLocaleString('fr-FR') : '';
    if (m.sender_role === 'system') {
      return '<div class="msg-system">' + esc(m.text) +
        '<small>' + esc(when) + '</small></div>';
    }
    const mine = (m.sender_role === 'passenger' && !threadState.asDriver) ||
      (m.sender_role === 'driver' && threadState.asDriver);
    return '<div class="msg-row' + (mine ? ' mine' : '') + '">' +
      '<div class="msg-bubble"><strong>' + esc(m.sender_name) + '</strong>' +
      '<p>' + esc(m.text) + '</p><small>' + esc(when) + '</small></div></div>';
  }).join('')
    : '<p class="live-note">Aucun message pour le moment. Écrivez au ' +
      (threadState.asDriver ? 'passager' : 'conducteur') +
      ' pour le rendez-vous, un retard, un bagage…</p>';
  body.innerHTML = '<h2 id="thread-title">' + esc(threadState.title) + '</h2>' +
    '<p class="live-note">Messages entre conducteur et passager de cette réservation uniquement. ' +
    'Ne partagez pas vos codes ou mots de passe.</p>' +
    '<div class="msg-list" id="msg-list">' + list + '</div>' +
    (threadState.canSend
      ? '<form id="msg-form" autocomplete="off">' +
        '<label class="field"><span class="field-label">Votre message (1000 caractères max)</span>' +
        '<textarea id="msg-text" rows="2" maxlength="1000" placeholder="Ex. : Je suis au rond-point, casquette rouge."></textarea></label>' +
        '<button type="submit" class="btn btn-primary btn-big"><svg class="ic"><use href="#i-send"/></svg> Envoyer</button></form>'
      : '<p class="live-note">Fil en lecture seule (réservation ou trajet annulé).</p>') +
    '<div class="live-actions">' +
    '<button type="button" class="btn btn-outline btn-small" id="msg-report-toggle">Signaler cette conversation</button></div>' +
    '<div id="msg-report-box" hidden>' +
    '<label class="field"><span class="field-label">Motif du signalement</span>' +
    '<input type="text" id="msg-report-reason" maxlength="120" placeholder="Ex. : insultes, demande d’argent hors trajet…"></label>' +
    '<button type="button" class="btn btn-danger btn-small" id="msg-report-send">Envoyer le signalement à l’équipe Yaaden</button>' +
    '<p class="live-note">L’équipe Yaaden ne lit ce fil que si vous le signalez.</p></div>';
  const listEl = document.getElementById('msg-list');
  if (listEl) listEl.scrollTop = listEl.scrollHeight;
  const form = document.getElementById('msg-form');
  if (form) form.addEventListener('submit', sendThreadMessage);
  const toggle = document.getElementById('msg-report-toggle');
  if (toggle) toggle.addEventListener('click', function () {
    const box = document.getElementById('msg-report-box');
    box.hidden = !box.hidden;
  });
  const sendReport = document.getElementById('msg-report-send');
  if (sendReport) sendReport.addEventListener('click', reportThread);
}

async function sendThreadMessage(e) {
  e.preventDefault();
  const input = document.getElementById('msg-text');
  const text = input.value.trim();
  if (!text) return;
  try {
    const res = await apiFetch('/messages', { method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ booking_id: threadState.bookingId,
        device_id: deviceId(), text: text }) });
    if (!res.data || !res.data.ok) {
      toast((res.data && res.data.error) || 'Envoi impossible pour le moment.');
      return;
    }
    input.value = '';
    openThread(threadState.bookingId, threadState.title);
  } catch (err) {
    toast('Envoi impossible hors ligne.');
  }
}

async function reportThread() {
  const reason = document.getElementById('msg-report-reason').value.trim();
  if (!reason) { toast('Indiquez le motif du signalement.'); return; }
  try {
    const res = await apiFetch('/messages?action=report', { method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ booking_id: threadState.bookingId,
        device_id: deviceId(), reason: reason }) });
    if (res.data && res.data.ok) {
      toast('Signalement envoyé à l’équipe Yaaden. Merci.');
      document.getElementById('msg-report-box').hidden = true;
    } else {
      toast((res.data && res.data.error) || 'Signalement impossible pour le moment.');
    }
  } catch (e) {
    toast('Signalement impossible hors ligne.');
  }
}

/* ---------- Passagers d'un trajet publié (conducteur) ---------- */
async function openPassengers(rideServerId, title) {
  threadState = { bookingId: null, title: title || 'Passagers',
    canSend: false, asDriver: true, passengersRideId: rideServerId };
  openThreadSheet();
  const body = document.getElementById('thread-body');
  body.innerHTML = '<h2 id="thread-title">' + esc(threadState.title) + '</h2>' +
    '<p class="live-note">Chargement des passagers…</p>';
  try {
    await ensureDevice();
    const res = await apiFetch('/bookings?ride_id=' +
      encodeURIComponent(rideServerId) + '&driver_id=' +
      encodeURIComponent(deviceId()));
    if (!res.data || !res.data.ok) {
      body.innerHTML = '<h2 id="thread-title">' + esc(threadState.title) + '</h2>' +
        '<p class="live-note">' + esc((res.data && res.data.error) ||
          'Passagers indisponibles pour le moment.') + '</p>';
      return;
    }
    const list = res.data.bookings || [];
    body.innerHTML = '<h2 id="thread-title">' + esc(threadState.title) + '</h2>' +
      (list.length ? list.map(function (b) {
        const fakeBooking = { serverBookingId: b.id, seats: b.seats,
          payment: b.payment };
        return '<div class="passenger-row">' +
          '<strong>' + esc(b.passenger_name) + '</strong>' +
          '<span class="live-note">' + b.seats + ' place' + (b.seats > 1 ? 's' : '') +
          (b.passenger_verified ? ' · téléphone vérifié' : '') + '</span>' +
          paymentBoxHTML(fakeBooking, null, 'driver') +
          '<div class="live-actions">' +
          '<button type="button" class="btn btn-primary btn-small" data-msg-open="' +
            esc(b.id) + '" data-msg-title="Messages — ' + esc(b.passenger_name) +
            '" data-msg-driver="1"><svg class="ic"><use href="#i-chat"/></svg> Messages</button>' +
          (b.passenger_phone
            ? '<a class="btn btn-wa btn-small" href="' +
              waLink(b.passenger_phone, 'Bonjour ' + b.passenger_name +
                ' ! Je suis votre conducteur Yaaden.') +
              '" target="_blank" rel="noopener"><svg class="ic"><use href="#i-wa"/></svg> WhatsApp</a>'
            : '') +
          '</div></div>';
      }).join('')
      : '<p class="live-note">Aucune réservation confirmée pour le moment.</p>');
  } catch (e) {
    body.innerHTML = '<h2 id="thread-title">' + esc(threadState.title) + '</h2>' +
      '<p class="live-note">Passagers indisponibles hors ligne.</p>';
  }
}

/* ---------- Favoris (itinéraires, sur ce téléphone) ---------- */
function isFavorite(from, to, type) {
  return favorites.some(function (f) {
    return f.from === from && f.to === to && f.type === type;
  });
}
function toggleFavorite(from, to, type) {
  if (isFavorite(from, to, type)) {
    favorites = favorites.filter(function (f) {
      return !(f.from === from && f.to === to && f.type === type);
    });
    toast('Retiré des favoris.');
  } else {
    favorites.push({ from: from, to: to, type: type });
    toast('Ajouté aux favoris');
  }
  saveJSON(LS_FAVORITES, favorites);
  renderFavorites();
}
function renderFavorites() {
  const box = document.getElementById('favorites-box');
  const chips = document.getElementById('favorite-chips');
  if (!box || !chips) return;
  box.hidden = favorites.length === 0;
  chips.innerHTML = favorites.map(function (f, i) {
    return '<button type="button" class="chip" data-fav-search="' + i + '"><svg class="ic"><use href="#i-star"/></svg> ' +
      esc(f.from) + ' → ' + esc(f.to) + '</button>';
  }).join('');
}

/* ---------- Historique complet ---------- */
async function loadHistory() {
  try {
    await ensureDevice();
    const res = await apiFetch('/bookings?passenger_id=' +
      encodeURIComponent(deviceId()) + '&history=1');
    if (res.status === 200 && res.data && res.data.ok) {
      historyBookings = res.data.bookings || [];
    } else if (historyBookings === null) historyBookings = [];
  } catch (e) {
    if (historyBookings === null) historyBookings = [];
  }
  if (currentTab === 'history') renderMyTrips();
}

function historyHTML() {
  const pastPublished = publishedTrips().filter(function (t) {
    return t.status === 'cancelled' || t.date < dateFromOffset(0) ||
      t.trip_status === 'finished';
  });
  let html = '<div class="section-head"><h2>Mes réservations (toutes)</h2></div>';
  if (historyBookings === null) {
    html += '<p class="live-note">Chargement de l’historique…</p>';
  } else if (!historyBookings.length) {
    html += '<div class="empty"><strong>Aucune réservation dans l’historique</strong></div>';
  } else {
    html += historyBookings.map(function (b) {
      const r = b.ride || {};
      const fakeBooking = { serverBookingId: b.id, seats: b.seats,
        payment: b.payment };
      return '<div class="passenger-row">' +
        '<strong>' + esc(r.from || '?') + ' → ' + esc(r.to || '?') + '</strong>' +
        '<span class="live-note">' + esc(r.date || '') + ' à ' + esc(r.time || '') +
        ' · ' + b.seats + ' place' + (b.seats > 1 ? 's' : '') +
        ' · ' + (b.status === 'cancelled' ? 'annulée' : 'confirmée') +
        (r.driver ? ' · conducteur ' + esc(r.driver) : '') + '</span>' +
        paymentBoxHTML(fakeBooking, r.price ? { price: r.price } : null, 'passenger') +
        '<div class="live-actions"><button type="button" class="btn btn-outline btn-small" ' +
        'data-msg-open="' + esc(b.id) + '" data-msg-title="Messages — ' +
        esc((r.from || '') + ' → ' + (r.to || '')) + '">' +
        '<svg class="ic"><use href="#i-chat"/></svg> Messages</button></div></div>';
    }).join('');
  }
  html += '<div class="section-head"><h2>Mes trajets publiés terminés ou annulés</h2></div>';
  html += pastPublished.length
    ? pastPublished.map(function (t) { return tripCardHTML(t); }).join('')
    : '<div class="empty"><strong>Aucun trajet terminé ou annulé</strong></div>';
  return html;
}

/* Branchements Lot 4 (appelé par init). */
function initLot4() {
  renderFavorites();
  renderNotifications();
  renderPushStatus();
  fetchNotifications();
  const bell = document.getElementById('bell-btn');
  if (bell) bell.addEventListener('click', function () {
    showScreen('notifications');
    fetchNotifications();
    renderPushStatus();
  });
  const markAll = document.getElementById('notif-mark-all');
  if (markAll) markAll.addEventListener('click', function () {
    markNotificationRead(null);
  });
  const refresh = document.getElementById('notif-refresh');
  if (refresh) refresh.addEventListener('click', fetchNotifications);
  const close = document.getElementById('thread-close');
  if (close) close.addEventListener('click', closeThreadSheet);
  const backdrop = document.getElementById('thread-backdrop');
  if (backdrop) backdrop.addEventListener('click', closeThreadSheet);
  document.addEventListener('click', function (e) {
    const notif = e.target.closest('[data-notif-id]');
    if (notif) {
      markNotificationRead(notif.dataset.notifId);
      showScreen('trips');
      return;
    }
    const fav = e.target.closest('[data-fav-search]');
    if (fav) {
      const f = favorites[Number(fav.dataset.favSearch)];
      if (f) {
        setSearchType(f.type || 'ville');
        document.getElementById('from').value = f.from;
        document.getElementById('to').value = f.to;
        runSearch();
      }
      return;
    }
    const favToggle = e.target.closest('[data-fav-toggle]');
    if (favToggle) {
      toggleFavorite(favToggle.dataset.favFrom, favToggle.dataset.favTo,
        favToggle.dataset.favType);
      renderDetail();
      return;
    }
    const pay = e.target.closest('[data-pay]');
    if (pay) {
      paymentTransition(pay.dataset.payBooking, pay.dataset.pay);
      return;
    }
    const msg = e.target.closest('[data-msg-open]');
    if (msg) {
      threadState.asDriver = msg.dataset.msgDriver === '1';
      const asDriver = threadState.asDriver;
      openThread(msg.dataset.msgOpen, msg.dataset.msgTitle || 'Messages')
        .then(function () { threadState.asDriver = asDriver; });
      return;
    }
    const passengers = e.target.closest('[data-passengers]');
    if (passengers) {
      openPassengers(passengers.dataset.passengers,
        passengers.dataset.passengersTitle || 'Passagers');
    }
  });
}


let __initDone = false;
function init() {
  if (__initDone) return; /* ne jamais brancher les écouteurs deux fois */
  __initDone = true;
  fillCitySelect(document.getElementById('from'), 'Kipé', CONAKRY_PLACES);
  fillCitySelect(document.getElementById('to'), 'Kaloum', CONAKRY_PLACES);
  fillCitySelect(document.getElementById('pub-from'), 'Kipé', CONAKRY_PLACES);
  fillCitySelect(document.getElementById('pub-to'), 'Kaloum', CONAKRY_PLACES);
  renderMeetingPicker('Kipé');
  document.getElementById('date').value = dateFromOffset(1);
  document.getElementById('date').min = dateFromOffset(0);
  document.getElementById('pub-date').value = dateFromOffset(1);
  document.getElementById('pub-date').min = dateFromOffset(0);
  renderPopularChips();
  renderSearchResults(upcomingTrips(searchType), typeTitle(searchType));
  renderMyTrips();
  fillProfileForm();
  renderAccount();
  renderVerifyStatus();
  renderPublishNote();
  refreshServer(); /* données partagées, en arrière-plan */
  setInterval(function () {
    if (!document.hidden) refreshServer();
  }, 60000); /* actualisation toutes les minutes */

  /* Bascule Entre villes / En ville (recherche + publication) */
  document.querySelectorAll('[data-search-type]').forEach(function (b) {
    b.addEventListener('click', function () { setSearchType(b.dataset.searchType); });
  });
  document.querySelectorAll('[data-pub-type]').forEach(function (b) {
    b.addEventListener('click', function () { setPubType(b.dataset.pubType); });
  });

  /* Navigation basse */
  document.querySelectorAll('.nav-btn').forEach(function (b) {
    b.addEventListener('click', function () { showScreen(b.dataset.screen, b.dataset.nav); });
  });

  /* Recherche */
  document.getElementById('search-form').addEventListener('submit', function (e) {
    e.preventDefault();
    if (document.getElementById('from').value === document.getElementById('to').value) {
      toast('Le départ et l\u2019arrivée doivent être différents.');
      return;
    }
    runSearch();
  });
  document.getElementById('swap-btn').addEventListener('click', function () {
    const f = document.getElementById('from'), t = document.getElementById('to');
    const v = f.value; f.value = t.value; t.value = v;
  });
  const showAllBtn = document.getElementById('show-all-btn');
  if (showAllBtn) showAllBtn.addEventListener('click', showAll);
  const geoBtn = document.getElementById('geo-btn');
  if (geoBtn) geoBtn.addEventListener('click', toggleGeo);
  const verifiedCb = document.getElementById('verified-only');
  if (verifiedCb) verifiedCb.addEventListener('change', function (e) {
    verifiedOnly = e.target.checked;
    renderResultsFilters();
    refreshResults();
  });
  document.querySelectorAll('.step-btn[data-step]').forEach(function (b) {
    b.addEventListener('click', function () {
      passengers = Math.max(1, Math.min(6, passengers + Number(b.dataset.step)));
      document.getElementById('passengers-val').textContent = passengers;
    });
  });
  const popularChips = document.getElementById('popular-chips');
  if (popularChips) popularChips.addEventListener('click', function (e) {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    document.getElementById('from').value = chip.dataset.from;
    document.getElementById('to').value = chip.dataset.to;
    document.getElementById('date').value = '';
    runSearch();
  });

  /* Clic sur une carte trajet (délégation) */
  document.addEventListener('click', function (e) {
    const liveBtn = e.target.closest('[data-live-action]');
    if (liveBtn) { handleLiveAction(liveBtn); return; }
    const sosOpen = e.target.closest('[data-sos-open]');
    if (sosOpen) { openSos(sosOpen.dataset.sosOpen); return; }
    const sosBtn = e.target.closest('[data-sos-action]');
    if (sosBtn) { handleSosAction(sosBtn); return; }
    const arrival = e.target.closest('[data-arrival]');
    if (arrival) {
      setTripStatus(arrival.dataset.arrivalTrip, arrival.dataset.arrival);
      renderMyTrips();
      refreshResults();
      toast(arrival.dataset.arrival === 'arrived' ? 'Vos passagers sont prévenus : vous êtes arrivé.' : 'Vos passagers sont prévenus : vous arrivez.');
      return;
    }
    const arrivalClear = e.target.closest('[data-arrival-clear]');
    if (arrivalClear) {
      setTripStatus(arrivalClear.dataset.arrivalClear, null);
      renderMyTrips();
      refreshResults();
      toast('Signal annulé.');
      return;
    }
    const card = e.target.closest('[data-trip]');
    if (card) { openDetail(card.dataset.trip); return; }
    const cancelB = e.target.closest('[data-cancel-booking]');
    if (cancelB) {
      cancelBookingById(cancelB.dataset.cancelBooking);
      return;
    }
    const cancelT = e.target.closest('[data-cancel-trip]');
    if (cancelT) {
      cancelTripById(cancelT.dataset.cancelTrip);
      return;
    }
    const star = e.target.closest('[data-rate-star]');
    if (star) {
      const box = star.closest('[data-rate-box]');
      if (box) {
        box.dataset.stars = star.dataset.rateStar;
        box.querySelectorAll('.rate-star').forEach(function (b) {
          b.classList.toggle('on', Number(b.dataset.rateStar) <= Number(star.dataset.rateStar));
        });
      }
      return;
    }
    const rateSend = e.target.closest('[data-rate-send]');
    if (rateSend) {
      const box = rateSend.closest('[data-rate-box]');
      const stars = box ? Number(box.dataset.stars || 0) : 0;
      if (!stars) { toast('Choisissez une note (étoiles).'); return; }
      const bookingId = rateSend.dataset.rateSend;
      const comment = box.querySelector('.rate-comment').value.trim();
      (async function () {
        try {
          await ensureDevice();
          const res = await apiFetch('/ratings', { method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ booking_id: bookingId, passenger_id: deviceId(),
              stars: stars, comment: comment }) });
          if (res.data && res.data.ok) {
            ratedBookings.push(bookingId);
            saveJSON(LS_RATED, ratedBookings);
            renderMyTrips();
            toast('Merci pour votre avis !');
            refreshServer();
          } else if (res.status === 409) {
            ratedBookings.push(bookingId);
            saveJSON(LS_RATED, ratedBookings);
            renderMyTrips();
            toast('Vous avez déjà noté ce trajet.');
          } else {
            toast((res.data && res.data.error) || 'Avis impossible pour le moment.');
          }
        } catch (err) { toast('Avis impossible hors ligne.'); }
      })();
    }
  });

  /* Onglets Mes trajets */
  document.querySelectorAll('.tab').forEach(function (tab) {
    tab.addEventListener('click', function () {
      document.querySelectorAll('.tab').forEach(function (t) { t.classList.remove('active'); });
      tab.classList.add('active');
      currentTab = tab.dataset.tab;
      renderMyTrips();
    });
  });

  /* Point de rendez-vous : lieu connu ou position GPS (action explicite) */
  document.getElementById('pub-meeting-place').addEventListener('change', function (e) {
    if (e.target.value === '__gps') return; /* le bouton GPS ci-dessous s'en charge */
    const c = placeCoords(e.target.value);
    pubMeeting = c ? { lat: c[0], lng: c[1], label: e.target.value, source: 'lieu' } : null;
    updateMeetingNote();
  });
  document.getElementById('pub-from').addEventListener('change', function (e) {
    if (!pubMeeting || pubMeeting.source !== 'gps') renderMeetingPicker(e.target.value);
  });
  document.getElementById('pub-use-position').addEventListener('click', function () {
    if (!('geolocation' in navigator)) {
      toast('La géolocalisation n’est pas disponible sur cet appareil.');
      return;
    }
    navigator.geolocation.getCurrentPosition(function (pos) {
      pubMeeting = { lat: pos.coords.latitude, lng: pos.coords.longitude,
        label: 'Ma position', source: 'gps' };
      document.getElementById('pub-meeting-place').value = '__gps';
      updateMeetingNote();
      toast('Point de rendez-vous : votre position actuelle.');
    }, function () {
      toast('Position refusée ou indisponible. Autorisez la localisation pour Yaaden, ou choisissez un lieu connu dans la liste.');
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 });
  });

  /* SOS : fermeture */
  document.getElementById('sos-close').addEventListener('click', closeSos);
  document.getElementById('sos-backdrop').addEventListener('click', closeSos);

  /* Publication */
  document.querySelectorAll('.step-btn[data-pub-step]').forEach(function (b) {
    b.addEventListener('click', function () {
      pubSeats = Math.max(1, Math.min(8, pubSeats + Number(b.dataset.pubStep)));
      document.getElementById('pub-seats-val').textContent = pubSeats;
    });
  });
  /* Après une publication : formulaire remis à zéro, on montre « Mes trajets ». */
  function afterPublish(from, to, msg) {
    document.getElementById('publish-form').reset();
    document.getElementById('pub-date').value = dateFromOffset(1);
    document.getElementById('pub-time').value = '08:00';
    pubSeats = 3;
    document.getElementById('pub-seats-val').textContent = '3';
    renderMeetingPicker(document.getElementById('pub-from').value);
    refreshResults();
    renderMyTrips();
    currentTab = 'published';
    document.querySelectorAll('.tab').forEach(function (t) { t.classList.toggle('active', t.dataset.tab === 'published'); });
    showScreen('trips');
    toast(msg);
  }
  document.getElementById('publish-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    const from = document.getElementById('pub-from').value;
    const to = document.getElementById('pub-to').value;
    if (from === to) { toast('Le départ et l\u2019arrivée doivent être différents.'); return; }
    if (!profile || !profile.name || !profile.phone) {
      showScreen('profile');
      toast('Complétez votre profil (nom + téléphone WhatsApp) avant de publier.');
      return;
    }
    // Statut de vérification : on le vérifie auprès du serveur si besoin.
    let st = myVerificationStatus();
    if (st !== 'verified' && !serverVerification) {
      try {
        const vRes = await apiFetch('/verifications?driver_id=' + encodeURIComponent(deviceId()));
        if (vRes.status === 200 && vRes.data.ok) {
          serverVerification = { status: vRes.data.status, plate: vRes.data.plate || '' };
          st = vRes.data.status;
        }
      } catch (err) { /* hors ligne : on se base sur le statut local */ }
    }
    if (st !== 'verified') {
      if (st === 'pending') {
        toast('Vérification en cours — vous pourrez publier dès que l\u2019équipe aura validé vos documents (sous 24 h).');
      } else {
        showScreen('profile');
        toast('Pour publier, faites d\u2019abord vérifier votre identité (onglet Profil).');
      }
      return;
    }
    const trip = {
      id:'mine-' + Date.now(),
      type: pubType,
      from: from, to: to,
      date: document.getElementById('pub-date').value,
      time: document.getElementById('pub-time').value,
      price: Number(document.getElementById('pub-price').value),
      seats: pubSeats,
      driver: profile.name,
      rating: 5.0, trips: 0,
      car: (profile && profile.car) ? profile.car : 'Véhicule non précisé',
      phone: profile.phone,
      options: ['clim','bagages','musique'].filter(function (o) { return document.getElementById('opt-' + o).checked; }),
      meeting: document.getElementById('pub-meeting').value.trim(),
      meeting_lat: pubMeeting ? pubMeeting.lat : null,
      meeting_lng: pubMeeting ? pubMeeting.lng : null,
      desc: document.getElementById('pub-desc').value.trim()
    };
    try {
      await ensureDevice();
      const res = await apiFetch('/rides', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ driver_id: deviceId(), driver: trip.driver, phone: trip.phone,
          type: trip.type, from: trip.from, to: trip.to, date: trip.date, time: trip.time,
          price: trip.price, seats: trip.seats, options: trip.options,
          meeting: trip.meeting, meeting_lat: trip.meeting_lat,
          meeting_lng: trip.meeting_lng, desc: trip.desc, car: trip.car }) });
      if (res.data && res.data.ok && res.data.ride) {
        trip.serverId = res.data.ride.id;
        myTrips.push(trip);
        saveJSON(LS_TRIPS, myTrips);
        afterPublish(from, to, 'Votre trajet ' + from + ' → ' + to + ' est publié ! Tous les utilisateurs de Yaaden peuvent le voir.');
        await refreshServer();
        return;
      }
      if (res.status === 403 && res.data && res.data.code === 'document_expired') {
        showScreen('profile');
        toast(res.data.error);
        refreshServer();
        return;
      }
      if (res.status === 403) {
        serverVerification = { status: 'none', plate: '' };
        showScreen('profile');
        toast('Votre identité n\u2019est pas vérifiée — faites une demande dans l\u2019onglet Profil.');
        return;
      }
      toast(res.data && res.data.error ? res.data.error : 'Publication impossible pour le moment.');
    } catch (err) {
      // Hors ligne : on garde le trajet sur le téléphone, il sera partagé
      // automatiquement dès que la connexion revient.
      trip.pendingSync = true;
      myTrips.push(trip);
      saveJSON(LS_TRIPS, myTrips);
      afterPublish(from, to, 'Trajet enregistré sur votre téléphone (hors ligne) — il sera partagé dès que vous serez en ligne.');
    }
  });

  /* Profil */
  document.getElementById('profile-form').addEventListener('submit', function (e) {
    e.preventDefault();
    profile = {
      name: document.getElementById('prof-name').value.trim(),
      phone: document.getElementById('prof-phone').value.trim(),
      car: document.getElementById('prof-car').value.trim()
    };
    saveJSON(LS_PROFILE, profile);
    fillProfileForm();
    toast('Profil enregistré !');
  });

  /* Vérification conducteur */
  document.getElementById('verify-id').addEventListener('change', function (e) { previewFile(e.target, 'verify-id-preview'); });
  document.getElementById('verify-selfie').addEventListener('change', function (e) { previewFile(e.target, 'verify-selfie-preview'); });
  document.getElementById('verify-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    const plate = document.getElementById('verify-plate').value.trim();
    const idInput = document.getElementById('verify-id');
    const selfieInput = document.getElementById('verify-selfie');
    if (!profile || !profile.name || !profile.phone) {
      toast('Complétez d\u2019abord votre profil (nom + téléphone WhatsApp) juste au-dessus.');
      return;
    }
    if (!plate) { toast('Indiquez votre plaque d\u2019immatriculation.'); return; }
    if (!idInput._data) { toast('Ajoutez la photo de votre pièce d\u2019identité.'); return; }
    if (!selfieInput._data) { toast('Ajoutez un selfie (photo de vous, face visible).'); return; }
    const driverFields = {};
    const fieldMap = { 'verify-license': 'license_number', 'verify-license-expiry': 'license_expiry',
      'verify-brand': 'vehicle_brand', 'verify-model': 'vehicle_model',
      'verify-color': 'vehicle_color', 'verify-registration-expiry': 'registration_expiry',
      'verify-insurance-expiry': 'insurance_expiry',
      'verify-insurance-company': 'insurance_company',
      'verify-insurance-policy': 'insurance_policy_number' };
    Object.keys(fieldMap).forEach(function (id) {
      const el = document.getElementById(id);
      if (el && el.value.trim()) driverFields[fieldMap[id]] = el.value.trim();
    });
    const seatsEl = document.getElementById('verify-seats');
    if (seatsEl && seatsEl.value) driverFields.vehicle_seats = Number(seatsEl.value);
    verification = { status:'pending', plate: plate, fields: driverFields, idDoc: idInput._data, selfie: selfieInput._data, at: new Date().toISOString() };
    // La demande part aussi au serveur (visible par l'équipe sur la page admin).
    try {
      await ensureDevice();
      const res = await apiFetch('/verifications', { method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.assign({ driver_id: deviceId(), driver_name: profile.name,
          driver_phone: profile.phone, plate: plate }, driverFields)) });
      if (res.data && res.data.ok) {
        verification.status = res.data.status;
        serverVerification = { status: res.data.status, plate: plate };
      } else {
        verification.pendingSync = true;
      }
    } catch (err) {
      verification.pendingSync = true;
    }
    saveJSON(LS_VERIFY, verification);
    renderVerifyStatus();
    renderPublishNote();
    refreshResults();
    renderMyTrips();
    const name = profile.name;
    window.open(waLink(SUPPORT_WA, name + ', conducteur Yaaden. Je viens d\u2019envoyer ma demande de vérification (plaque ' + plate + '). Voici mes documents :'), '_blank');
    toast(verification.pendingSync
      ? 'Demande enregistrée (hors ligne) — elle sera envoyée dès que vous serez en ligne. Envoyez vos photos à l\u2019équipe sur WhatsApp.'
      : 'Demande envoyée ! Envoyez vos photos à l\u2019équipe sur WhatsApp.');
  });

  /* Compte téléphone + OTP */
  document.getElementById('account-form').addEventListener('submit', function (e) {
    e.preventDefault();
    requestOtp();
  });
  document.getElementById('acct-verify').addEventListener('click', verifyOtp);

  /* Feuille détail */
  document.getElementById('detail-close').addEventListener('click', closeDetail);
  document.getElementById('sheet-backdrop').addEventListener('click', closeDetail);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { closeDetail(); closeChat(); closeSos(); closeThreadSheet(); } });
  document.getElementById('detail-body').addEventListener('click', function (e) {
    const step = e.target.closest('[data-detail-step]');
    if (step) {
      const trip = findTrip(currentDetailId);
      detailSeats = Math.max(1, Math.min(seatsLeft(trip), detailSeats + Number(step.dataset.detailStep)));
      renderDetail();
      return;
    }
    if (e.target.closest('#detail-book')) { confirmBooking(); return; }
    if (e.target.closest('#detail-cancel-booking')) {
      const b = myBookingFor(currentDetailId);
      closeDetail();
      if (b) cancelBookingById(b.id);
      return;
    }
    if (e.target.closest('#detail-report')) {
      const box = document.getElementById('report-box');
      if (box) box.hidden = !box.hidden;
      return;
    }
    if (e.target.closest('#report-send')) {
      const trip = findTrip(currentDetailId);
      const reason = document.getElementById('report-reason').value.trim();
      if (!reason) { toast('Indiquez le motif du signalement.'); return; }
      (async function () {
        try {
          await ensureDevice();
          const res = await apiFetch('/reports', { method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ reporter_id: deviceId(),
              ride_id: trip && trip.serverId ? trip.serverId : undefined,
              target_name: trip ? trip.driver : '',
              reason: reason,
              details: document.getElementById('report-details').value.trim() }) });
          if (res.data && res.data.ok) {
            toast('Signalement envoyé à l’équipe Yaaden. Merci.');
            document.getElementById('report-box').hidden = true;
          } else {
            toast((res.data && res.data.error) || 'Signalement impossible pour le moment.');
          }
        } catch (err) { toast('Signalement impossible hors ligne.'); }
      })();
      return;
    }
    if (e.target.closest('#detail-block')) {
      const trip = findTrip(currentDetailId);
      if (!trip || !trip.driver_key) return;
      (async function () {
        try {
          await ensureDevice();
          const res = await apiFetch('/reports?action=block', { method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ device_id: deviceId(), blocked_driver_key: trip.driver_key }) });
          if (res.data && res.data.ok) {
            blockedKeys = res.data.blocked || blockedKeys.concat([trip.driver_key]);
            saveJSON(LS_BLOCKED, blockedKeys);
            closeDetail();
            refreshResults();
            toast('Conducteur bloqué : ses trajets ne s’afficheront plus.');
          } else {
            toast((res.data && res.data.error) || 'Blocage impossible pour le moment.');
          }
        } catch (err) { toast('Blocage impossible hors ligne.'); }
      })();
    }
  });

  /* Appel aux conducteurs (bannière de l'accueil) */
  const driverCta = document.getElementById('driver-cta-btn');
  if (driverCta) driverCta.addEventListener('click', function () { showScreen('publish'); });

  /* Assistante Yaa */
  renderChatChips();
  chatEl('chat-wa').href = waLink(SUPPORT_WA, SUPPORT_WA_MSG);
  chatEl('chat-fab').addEventListener('click', toggleChat);
  chatEl('chat-close').addEventListener('click', closeChat);
  chatEl('chat-greeting-close').addEventListener('click', function (e) {
    e.stopPropagation();
    chatEl('chat-greeting').hidden = true;
  });
  chatEl('chat-greeting').addEventListener('click', openChat);
  chatEl('chat-chips').addEventListener('click', function (e) {
    const chip = e.target.closest('.chat-chip');
    if (chip) sendChat(chip.dataset.chip);
  });
  chatEl('chat-form').addEventListener('submit', function (e) {
    e.preventDefault();
    const input = chatEl('chat-input');
    sendChat(input.value);
    input.value = '';
    input.focus();
  });
  const suiviToken = new URLSearchParams(window.location.search).get('suivi');
  if (suiviToken) {
    startSuivi(suiviToken);
  } else {
    scheduleGreeting();
  }

  initPhase14(); /* Phase 14 : corridors, filtres, publication progressive */
  initLot4(); /* Lot 4 : notifications, messagerie, favoris */

  /* Service worker (hors-ligne) */
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(function () { /* silencieux */ });
  }
}

document.addEventListener('DOMContentLoaded', init);
