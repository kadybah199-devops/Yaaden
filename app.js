/* Yaaden — covoiturage en Guinée. Un service Digifind.
   V7 : backend partagé (Vercel + Blob) — trajets, réservations, alertes
   d'arrivée et vérifications visibles par tous les téléphones. Hors ligne,
   l'appli continue avec la démo et les données locales. */
'use strict';

/* ---------- Constantes ---------- */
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
/* API du backend partagé (adresse absolue : l'appli Android appelle le site). */
const API_BASE = 'https://yaaden.vercel.app/api';
/* WhatsApp d'assistance Yaaden (équipe Digifind à Conakry). */
const SUPPORT_WA = '224620685645';
const SUPPORT_WA_MSG = 'Bonjour, j\u2019ai besoin d\u2019aide sur Yaaden.';
const AVATAR_COLORS = ['#00B894','#3DDC97','#4D9DE0','#8B7CF6','#E86AA8','#2BB3A3','#1B6FA8','#5B4DBC'];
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
    driver_key: r.driver_key || '',
    rating_avg: (r.rating_avg === undefined ? null : r.rating_avg),
    rating_count: r.rating_count || 0,
    vehicle: r.vehicle || null,
    trip_status: r.trip_status || 'idle', status: r.status || 'active'
  };
}
/* Fusionne les réservations du serveur dans la liste locale (affichage). */
function mergeServerBookings() {
  const localOnly = bookings.filter(function (b) { return !b.serverBookingId; });
  const fromServer = serverBookings.map(function (b) {
    return { id: 'sb-' + b.id, serverBookingId: b.id, tripId: 'srv-' + b.ride_id,
      seats: b.seats, at: b.created_at, passenger_verified: !!b.passenger_verified,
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
  renderPublishNote();
  refreshResults();
  renderMyTrips();
  renderVerifyStatus();
  renderAccount();
  if (currentDetailId) renderDetail();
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
function verifyLineHTML(v) {
  if (v.status === 'verified') return '<div class="verify-line ok"><svg class="ic"><use href="#i-shield"/></svg><span><b>Conducteur vérifié</b> — pièce d\u2019identité et permis contrôlés par l\u2019équipe Yaaden.</span></div>';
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
      '<div class="route-visual" aria-hidden="true"><span class="rv-dot"></span><span class="rv-line"></span><span class="rv-dot end"></span></div>' +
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
function renderResults(list, title) {
  const box = document.getElementById('results');
  document.getElementById('results-title').textContent = title || 'Prochains départs';
  document.getElementById('results-count').textContent = list.length ? list.length + ' trajet' + (list.length > 1 ? 's' : '') : '';
  if (!list.length) {
    box.innerHTML = '<div class="empty"><strong>Aucun trajet pour le moment</strong>' +
      '<p>Les trajets publiés par les conducteurs apparaîtront ici. Essayez une autre date, ou publiez votre propre trajet.</p>' +
      '<button type="button" class="btn btn-navy btn-small" id="empty-publish">Publier un trajet</button></div>';
    const b = document.getElementById('empty-publish');
    if (b) b.addEventListener('click', function () { showScreen('publish'); });
    return;
  }
  box.innerHTML = list.map(tripCardHTML).join('');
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
  if (!trip.rating_count) return '';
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
/* Filtres actifs : conducteurs vérifiés, puis « Près de moi » (ou tri par distance). */
function applyFilters(list) {
  let out = list;
  if (verifiedOnly) out = out.filter(function (t) { return driverVerification(t).status === 'verified'; });
  if (geoMode && userPos) {
    const near = nearbyTrips(out, searchType);
    out = near.length ? near : sortByDistance(out);
  } else if (userPos) {
    out = sortByDistance(out);
  }
  return out;
}
/* Bandeau « voitures près de vous » au-dessus des résultats. */
function renderGeoBanner(list) {
  const b = document.getElementById('geo-banner');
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
  document.getElementById('popular-chips').innerHTML = popular.map(function (p, i) {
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
}

/* ---------- Mes trajets ---------- */
function renderMyTrips() {
  const box = document.getElementById('my-trips');
  const published = publishedTrips().filter(function (t) { return !t.server || t.status !== 'cancelled'; });
  document.getElementById('count-bookings').textContent = bookings.length || '';
  document.getElementById('count-published').textContent = published.length || '';
  document.getElementById('trips-dot').hidden = bookings.length === 0 && published.length === 0;

  if (currentTab === 'bookings') {
    if (!bookings.length) {
      box.innerHTML = '<div class="empty"><strong>Aucune réservation pour le moment</strong>' +
        '<button type="button" class="btn btn-primary btn-small" id="empty-search">Rechercher un trajet</button></div>';
      document.getElementById('empty-search').addEventListener('click', function () { showScreen('search'); });
      return;
    }
    box.innerHTML = bookings.map(function (b) {
      let trip = findTrip(b.tripId);
      if (!trip && b.rideSummary) {
        const r = b.rideSummary;
        trip = { id: b.tripId, serverId: r.id, server: true, type: r.type,
          from: r.from, to: r.to, date: r.date, time: r.time, price: r.price,
          seats: r.seats, seatsLeftServer: r.seats_left, driver: r.driver,
          driver_key: r.driver_key || '', rating_avg: null, rating_count: 0,
          car: r.car || '', phone: r.phone || '', options: [], meeting: r.meeting || '',
          desc: '', mine: false, verified: false, plate: r.plate || '',
          trip_status: r.trip_status || 'idle', status: r.status || 'active' };
      }
      if (!trip) return '';
      const finished = trip.date < dateFromOffset(0) || trip.trip_status === 'arrived';
      const canRate = finished && b.serverBookingId &&
        ratedBookings.indexOf(b.serverBookingId) === -1;
      const rateHTML = canRate
        ? '<div class="rate-box" data-rate-box="' + esc(b.serverBookingId) + '">' +
          '<strong>Noter le conducteur</strong>' +
          '<div class="rate-stars">' + [1,2,3,4,5].map(function (n) {
            return '<button type="button" class="rate-star" data-rate-star="' + n +
              '" data-rate-booking="' + esc(b.serverBookingId) + '" aria-label="' + n + ' étoile(s)">★</button>';
          }).join('') + '</div>' +
          '<input type="text" class="rate-comment" maxlength="500" placeholder="Votre avis (facultatif)">' +
          '<button type="button" class="btn btn-primary btn-small" data-rate-send="' +
            esc(b.serverBookingId) + '">Envoyer mon avis</button></div>'
        : (finished && b.serverBookingId
          ? '<div class="booked-ok"><svg class="ic"><use href="#i-star"/></svg>Merci pour votre avis !</div>' : '');
      const msg = 'Bonjour ' + trip.driver + ' ! Je suis passager Yaaden pour le trajet ' +
        trip.from + ' → ' + trip.to + ' du ' + shortDate(trip.date) + ' à ' + trip.time +
        ' (' + b.seats + ' place' + (b.seats > 1 ? 's' : '') + ').';
      return '<div>' + tripCardHTML(trip) +
        arrivalStatusHTML(trip) + rateHTML +
        '<div class="my-trip-actions">' +
          (trip.phone
            ? '<a class="btn btn-wa btn-small" href="' + waLink(trip.phone, msg) + '" target="_blank" rel="noopener"><svg class="ic"><use href="#i-wa"/></svg> WhatsApp</a>'
            : '') +
          '<button type="button" class="btn btn-danger btn-small" data-cancel-booking="' + esc(b.id) + '">Annuler</button>' +
        '</div></div>';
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
      return '<div>' + tripCardHTML(t) +
        (st === 'arrived'
          ? '<div class="arrival-status arrived"><svg class="ic"><use href="#i-pin"/></svg><span><b>Vous avez signalé : je suis arrivé.</b> Vos passagers le voient.</span> <button type="button" class="link-btn" data-arrival-clear="' + esc(t.id) + '">Annuler</button></div>'
          : st === 'arriving'
          ? '<div class="arrival-status arriving"><svg class="ic"><use href="#i-car"/></svg><span><b>Vous avez signalé : j’arrive.</b> Vos passagers le voient.</span> <button type="button" class="link-btn" data-arrival-clear="' + esc(t.id) + '">Annuler</button></div>'
          : '') +
        '<div class="my-trip-actions">' +
          '<span class="booking-badge" style="align-self:center">' + reserved + ' place' + (reserved > 1 ? 's' : '') + ' réservée' + (reserved > 1 ? 's' : '') + '</span>' +
          '<button type="button" class="btn btn-outline btn-small" data-arrival="arriving" data-arrival-trip="' + esc(t.id) + '">J’arrive</button>' +
          '<button type="button" class="btn btn-primary btn-small" data-arrival="arrived" data-arrival-trip="' + esc(t.id) + '">Je suis arrivé</button>' +
        '</div>' +
        '<div class="my-trip-actions">' +
          '<a class="btn btn-wa btn-small" href="https://wa.me/?text=' + encodeURIComponent(notifyMsg) + '" target="_blank" rel="noopener"><svg class="ic"><use href="#i-wa"/></svg> Prévenir les passagers</a>' +
          '<button type="button" class="btn btn-danger btn-small" data-cancel-trip="' + esc(t.id) + '">Supprimer le trajet</button>' +
        '</div></div>';
    }).join('');
  }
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
    '<p class="detail-route"><b>' + esc(prettyDate(trip.date)) + '</b> · départ à <b>' + esc(trip.time) + '</b></p>' +
    verifyLineHTML(v) +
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
      '<div class="detail-cell wide"><div class="lbl">Plaque d\u2019immatriculation</div><div class="val plate-val">' + esc(v.plate || 'Non précisée') + '</div></div>' +
    '</div>' +
    '<div class="trip-meta" style="margin:0 0 16px">' + optionPills(trip) + '</div>';
  if (trip.desc) html += '<p class="detail-desc">' + esc(trip.desc) + '</p>';
  if (trip.rating_count) {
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
  if (trip.mine) {
    html += '<div class="booked-ok"><svg class="ic"><use href="#i-car"/></svg>C\u2019est votre trajet publié.</div>';
  } else if (booked) {
    html += '<div class="booked-ok"><svg class="ic"><use href="#i-check"/></svg>Vous avez réservé ' + booked.seats +
      ' place' + (booked.seats > 1 ? 's' : '') + ' sur ce trajet.</div>' +
      arrivalStatusHTML(trip) +
      '<div class="sheet-actions"><button type="button" class="btn btn-danger" id="detail-cancel-booking">Annuler ma réservation</button></div>';
  } else if (left === 0) {
    html += '<div class="booked-ok" style="background:#FFF1F1;color:var(--danger)">Ce trajet est complet.</div>';
  } else {
    html += '<div class="booking-box"><h3>Réserver mes places</h3>' +
      '<div class="booking-row"><span>Nombre de places</span>' +
      '<div class="stepper"><button type="button" class="step-btn" data-detail-step="-1">−</button>' +
      '<span class="step-val" id="detail-seats-val">' + detailSeats + '</span>' +
      '<button type="button" class="step-btn" data-detail-step="1">+</button></div></div>' +
      '<div class="total-line"><span>Total à payer au conducteur</span><span>' + esc(fmtGNF(total)) + '</span></div></div>' +
      '<div class="sheet-actions"><button type="button" class="btn btn-primary btn-big" id="detail-book">' +
      '<svg class="ic"><use href="#i-check"/></svg> Confirmer la réservation</button>' +
      '<p class="form-note" style="margin:0"><svg class="ic"><use href="#i-money"/></svg> Aucun paiement en ligne pour le moment : payez en espèces ou via Orange Money, directement au conducteur.</p></div>';
  }
  document.getElementById('detail-body').innerHTML = html;
  if (trip.rating_count && trip.driver_key) {
    apiFetch('/ratings?driver_key=' + encodeURIComponent(trip.driver_key))
      .then(function (res) {
        const box = document.getElementById('detail-reviews');
        if (!box || !res.data || !res.data.ok) return;
        box.innerHTML = (res.data.ratings || []).slice(0, 5).map(function (r) {
          return '<div class="review"><b>' + esc(r.first_name) + '</b> · ' +
            '★'.repeat(r.stars) + (r.comment ? '<p>' + esc(r.comment) + '</p>' : '') + '</div>';
        }).join('');
      }).catch(function () {});
  }
}
function closeDetail() {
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
      closeDetail();
      toast('Réservation confirmée : ' + detailSeats + ' place' + (detailSeats > 1 ? 's' : '') + ' — ' + trip.from + ' → ' + trip.to + ' !');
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
  { keys:['arrive','arrivee','ou est','pres de moi','a cote','geolocalisation','position','pret'], answer:'Touchez « Voitures près de moi » sur l\u2019accueil : Yaaden utilise votre position pour montrer les départs proches de vous. Et quand vous avez réservé, le conducteur signale « J\u2019arrive » puis « Je suis arrivé » : vous le voyez dans « Mes trajets ». Vous pouvez aussi lui écrire sur WhatsApp pour savoir où il en est.' },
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
function showScreen(name) {
  document.querySelectorAll('.screen').forEach(function (s) { s.classList.remove('active'); });
  document.querySelectorAll('.nav-btn').forEach(function (b) { b.classList.toggle('active', b.dataset.screen === name); });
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
let __initDone = false;
function init() {
  if (__initDone) return; /* ne jamais brancher les écouteurs deux fois */
  __initDone = true;
  fillCitySelect(document.getElementById('from'), 'Kipé', CONAKRY_PLACES);
  fillCitySelect(document.getElementById('to'), 'Kaloum', CONAKRY_PLACES);
  fillCitySelect(document.getElementById('pub-from'), 'Kipé', CONAKRY_PLACES);
  fillCitySelect(document.getElementById('pub-to'), 'Kaloum', CONAKRY_PLACES);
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
    b.addEventListener('click', function () { showScreen(b.dataset.screen); });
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
  document.getElementById('show-all-btn').addEventListener('click', showAll);
  document.getElementById('geo-btn').addEventListener('click', toggleGeo);
  document.getElementById('verified-only').addEventListener('change', function (e) {
    verifiedOnly = e.target.checked;
    refreshResults();
  });
  document.querySelectorAll('.step-btn[data-step]').forEach(function (b) {
    b.addEventListener('click', function () {
      passengers = Math.max(1, Math.min(6, passengers + Number(b.dataset.step)));
      document.getElementById('passengers-val').textContent = passengers;
    });
  });
  document.getElementById('popular-chips').addEventListener('click', function (e) {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    document.getElementById('from').value = chip.dataset.from;
    document.getElementById('to').value = chip.dataset.to;
    document.getElementById('date').value = '';
    runSearch();
  });

  /* Clic sur une carte trajet (délégation) */
  document.addEventListener('click', function (e) {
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
      desc: document.getElementById('pub-desc').value.trim()
    };
    try {
      await ensureDevice();
      const res = await apiFetch('/rides', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ driver_id: deviceId(), driver: trip.driver, phone: trip.phone,
          type: trip.type, from: trip.from, to: trip.to, date: trip.date, time: trip.time,
          price: trip.price, seats: trip.seats, options: trip.options,
          meeting: trip.meeting, desc: trip.desc, car: trip.car }) });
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
      'verify-insurance-expiry': 'insurance_expiry' };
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
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { closeDetail(); closeChat(); } });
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
  document.getElementById('driver-cta-btn').addEventListener('click', function () { showScreen('publish'); });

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
  scheduleGreeting();

  /* Service worker (hors-ligne) */
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(function () { /* silencieux */ });
  }
}

document.addEventListener('DOMContentLoaded', init);
