// StockPilot – Oberfläche (ohne Build-Schritt, reines JavaScript)
const $app = document.getElementById('app');
const state = { user: null, suppliers: [], whatsapp: false, route: '', param: '', unread: 0, scanner: null, lager: [], baustellen: [], scanHandler: null };

// ---------- Hilfen ----------
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const eur = n => (typeof n === 'number' ? n.toLocaleString('de-DE', { style: 'currency', currency: 'EUR' }) : '–');
const dt = s => (s ? new Date(s.replace(' ', 'T') + 'Z').toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : '');
const isChef = () => state.user?.role === 'chef';

// ---------- Anmeldung: dieselben Zugänge wie im Reich Wiki (Supabase) ----------
const CFG = window.STOCKPILOT_CONFIG || {};
const API = String(CFG.apiUrl || '').replace(/\/$/, '');
// Gleicher Speicher-Schlüssel wie das Wiki: Wer im Wiki angemeldet ist, ist es hier auch (gleiche Adresse).
const sb = !CFG.demo && window.supabase && CFG.supabaseUrl
  ? window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, { auth: { persistSession: true, autoRefreshToken: true, storageKey: 'reich-wiki-auth' } })
  : null;
const ZUGANG_FEHLER = {
  passwort_zu_kurz: 'Das Passwort muss mindestens 7 Zeichen haben.', passwort_zu_lang: 'Das Passwort darf höchstens 72 Zeichen haben.',
  passwort_gleich: 'Das neue Passwort muss sich vom bisherigen unterscheiden.', benutzername_ungueltig: 'Benutzername: nur Kleinbuchstaben, Ziffern und . _ - (3–32 Zeichen).',
  benutzername_vergeben: 'Diesen Benutzernamen gibt es schon.', letzter_chef: 'Es muss mindestens ein aktiver Chef bleiben.',
  nicht_selbst_sperren: 'Du kannst dich nicht selbst sperren.', nur_chef: 'Nur für den Chef-Zugang.', passwort_aendern: 'Bitte zuerst dein eigenes Passwort ändern.',
  zugang_gesperrt: 'Dieser Zugang ist gesperrt.', nicht_angemeldet: 'Bitte erneut anmelden.',
};
const auth = {
  async token() {
    if (sb) return (await sb.auth.getSession()).data.session?.access_token || null;
    return store.get('sp_demo_token');
  },
  async signIn(username, password) {
    const u = String(username || '').trim().toLowerCase();
    if (!sb) { store.set('sp_demo_token', 'demo-' + u); return; }
    const r = await sb.auth.signInWithPassword({ email: `${u}@${CFG.usernameDomain}`, password });
    if (r.error) throw new Error(/invalid/i.test(r.error.message) ? 'Benutzername oder Passwort stimmt nicht.' : r.error.message);
  },
  async signOut() { if (sb) await sb.auth.signOut().catch(() => {}); store.set('sp_demo_token', null); },
  // Zugangsverwaltung läuft über die Wiki-Funktion „zugaenge“ (gleiche Konten für Wiki und StockPilot)
  async zugaenge(action, payload = {}) {
    if (!sb) throw new Error('In der lokalen Vorschau gibt es keine Passwörter und Zugänge.');
    const res = await sb.functions.invoke('zugaenge', { body: { action, ...payload } });
    if (res.error) {
      let d = null;
      try { d = await res.error.context.json(); } catch { /* keine Details */ }
      throw new Error(ZUGANG_FEHLER[d?.error] || d?.error || res.error.message);
    }
    return res.data;
  },
};
async function authHeaders() { const t = await auth.token(); return t ? { Authorization: 'Bearer ' + t } : {}; }
const fotoUrl = f => (f && f.startsWith('/') ? API + f : f);

async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(API + '/api' + path, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(await authHeaders()) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    const e = new Error('Keine Verbindung zum Server (Funkloch?).');
    e.offline = true;
    throw e;
  }
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (res.status === 401) { state.user = null; renderLogin(); throw new Error('Bitte erneut anmelden.'); }
  if (res.status === 403 && data?.mustChange) { renderPasswordChange(true); throw new Error(data.error); }
  if (!res.ok) { const e = new Error(data?.error || `Fehler ${res.status}`); e.status = res.status; e.data = data; throw e; }
  return data;
}

// CSV-Dateien mit Anmeldung herunterladen (ein normaler Link kann keinen Anmelde-Header mitschicken)
async function downloadFile(path) {
  try {
    const res = await fetch(API + path, { headers: await authHeaders() });
    if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || `Fehler ${res.status}`);
    const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '')?.[1] || 'export.csv';
    const url = URL.createObjectURL(await res.blob());
    const a = Object.assign(document.createElement('a'), { href: url, download: name });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  } catch (e) { toast(e.message, true); }
}
document.addEventListener('click', e => {
  const a = e.target.closest?.('a[href^="/api/export/"]');
  if (!a) return;
  e.preventDefault();
  downloadFile(a.getAttribute('href'));
});

let toastTimer;
// Kurze Meldung unten. Optional mit Knopf (z. B. „Rückgängig“) – dann bleibt sie länger stehen.
function toast(msg, bad = false, { action, onAction } = {}) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  if (action) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = action;
    b.onclick = () => { t.className = ''; onAction(); };
    t.appendChild(b);
  }
  t.className = 'show' + (bad ? ' bad' : '') + (action ? ' act' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = ''; }, action ? 7000 : 3200);
}

// ---------- Kleine Speicherhilfen (Handy) ----------
const store = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* voll oder gesperrt */ } },
};
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const userKey = k => `sp_${state.user?.id}_${k}`;

// Buchungsarten
const TYP = {
  entnahme: { label: 'Entnahme', sign: '−', verb: 'entnommen' },
  rueckgabe: { label: 'Rückgabe', sign: '+', verb: 'zurückgebucht' },
  zugang: { label: 'Zugang', sign: '+', verb: 'zugebucht' },
  korrektur: { label: 'Inventur', sign: '±', verb: 'gesetzt' },
  umbuchung: { label: 'Umbuchung', sign: '⇄', verb: 'umgebucht' },
  storno: { label: 'Rückgängig', sign: '↺', verb: 'rückgängig gemacht' },
  angelegt: { label: 'Angelegt', sign: '+', verb: 'angelegt' },
  geloescht: { label: 'Gelöscht', sign: '×', verb: 'gelöscht' },
};

// Lager und Baustellen (für Auswahllisten), einmal pro Sitzung laden
async function loadLists(force = false) {
  if (!force && state.listsLoaded) return;
  const [l, b] = await Promise.all([api('/lager'), api('/baustellen')]);
  state.lager = l.lager;
  state.baustellen = b.baustellen;
  state.listsLoaded = true;
}
const meinFahrzeug = () => state.lager.find(l => l.typ === 'fahrzeug' && l.user_id === state.user?.id);

function baustelleSelect(id = 'bst', selected = store.get(userKey('baustelle'))) {
  return `<select id="${id}" aria-label="Baustelle">
    <option value="">– ohne Baustelle –</option>
    ${state.baustellen.map(b => `<option value="${b.id}" ${String(b.id) === String(selected) ? 'selected' : ''}>${esc(b.name)}${b.nummer ? ' (' + esc(b.nummer) + ')' : ''}</option>`).join('')}
    <option value="neu">+ Neue Baustelle …</option></select>`;
}
// „+ Neue Baustelle …“ gewählt → Namen abfragen und anlegen
function wireBaustelleSelect(sel) {
  sel.addEventListener('change', async () => {
    if (sel.value !== 'neu') { store.set(userKey('baustelle'), sel.value); return; }
    const name = prompt('Name der Baustelle (z. B. „Müller, Bad EG“):');
    if (!name) { sel.value = ''; return; }
    try {
      const r = await api('/baustellen', { method: 'POST', body: { name } });
      await loadLists(true);
      sel.innerHTML = baustelleSelect('x', r.id).replace(/^<select[^>]*>|<\/select>$/g, '');
      sel.value = String(r.id);
      store.set(userKey('baustelle'), sel.value);
    } catch (e) { toast(e.message, true); sel.value = ''; }
  });
}
function lagerSelect(id, selected, list = state.lager) {
  return `<select id="${id}">${list.map(l => `<option value="${l.id}" ${String(l.id) === String(selected) ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select>`;
}

// ---------- Offline-Puffer ----------
// Fällt das Netz aus (Keller, Funkloch), werden Buchungen auf dem Handy gespeichert und automatisch
// nachgesendet. Jede Buchung hat eine Kennung, damit sie auch bei doppeltem Senden nur einmal zählt.
const QUEUE = 'sp_queue';
const queue = () => store.get(QUEUE, []);
function setQueueBadge() {
  const n = queue().length;
  const el = document.getElementById('offlineBadge');
  if (el) { el.textContent = `⏳ ${n}`; el.classList.toggle('hidden', !n); el.title = `${n} Buchung(en) warten auf Netz`; }
}
function enqueue(item) {
  store.set(QUEUE, [...queue(), { ...item, ts: Date.now() }]);
  setQueueBadge();
}
let flushing = false;
async function flushQueue() {
  if (flushing || !state.user || !queue().length) return;
  flushing = true;
  let ok = 0;
  try {
    for (const item of queue()) {
      try {
        await api(item.path, { method: 'POST', body: item.body });
        ok++;
      } catch (e) {
        if (e.offline) break; // immer noch kein Netz
        toast(`Offline-Buchung „${item.label}“ abgelehnt: ${e.message}`, true);
      }
      store.set(QUEUE, queue().filter(q => q.body.client_id !== item.body.client_id));
    }
  } finally {
    flushing = false;
    setQueueBadge();
  }
  if (ok) toast(`✓ ${ok} Offline-Buchung(en) übertragen.`);
}
window.addEventListener('online', flushQueue);
document.addEventListener('sp:refresh', () => state.refresh?.());
setInterval(flushQueue, 30000);

// Artikelliste für das Scannen ohne Netz (nur das Nötigste, ohne Preise)
async function cacheProducts() {
  try {
    const r = await api('/products');
    store.set('sp_products', r.products.map(p => ({ id: p.id, ean: p.ean, artikelnummer: p.artikelnummer, werksnummer: p.werksnummer, bezeichnung: p.bezeichnung, einheit: p.einheit })));
  } catch { /* egal */ }
}

// ---------- Handscanner (Tastatur-Scanner) ----------
// Handscanner tippen den Code sehr schnell und drücken Enter. Das wird überall erkannt,
// auch wenn gerade kein Eingabefeld aktiv ist.
let kbBuf = '';
let kbLast = 0;
document.addEventListener('keydown', e => {
  if (!state.user) return;
  const tag = e.target?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.ctrlKey || e.altKey || e.metaKey) return;
  const now = Date.now();
  if (now - kbLast > 80) kbBuf = '';
  kbLast = now;
  if (e.key === 'Enter') {
    if (kbBuf.length >= 4) { e.preventDefault(); handleCode(kbBuf); }
    kbBuf = '';
  } else if (e.key.length === 1) kbBuf += e.key;
});
function handleCode(code) {
  if (state.scanHandler) state.scanHandler(code);
  else lookupCode(code);
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const s = document.createElement('script');
    s.src = src; s.onload = resolve; s.onerror = () => reject(new Error('Bibliothek konnte nicht geladen werden.'));
    document.head.appendChild(s);
  });
}

const ICON = {
  scan: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2"/><path d="M7 8v8M10 8v8M13 8v8M17 8v8"/></svg>',
  box: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="m3 8 9 5 9-5M12 13v8"/></svg>',
  cart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="20" r="1.4"/><circle cx="18" cy="20" r="1.4"/><path d="M2 3h3l2.6 12.2a2 2 0 0 0 2 1.6h8.2a2 2 0 0 0 2-1.5L22 8H6"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/></svg>',
  list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/></svg>',
  gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
  home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/></svg>',
  truck: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M1 5h13v11H1zM14 9h4l4 4v3h-8z"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="18" r="2"/></svg>',
  doc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M6 2h9l5 5v15H6z"/><path d="M14 2v6h6M9 13h8M9 17h8"/></svg>',
  site: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M3 21h18M5 21V10l7-5 7 5v11M10 21v-6h4v6"/></svg>',
  mic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
  count: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 11l3 3 8-8"/><path d="M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9"/></svg>',
};

// ---------- Start ----------
async function boot() {
  try {
    if (!await auth.token()) return renderLogin();
    const me = await fetch(API + '/api/me', { headers: await authHeaders() });
    if (me.status === 401) return renderLogin();
    if (!me.ok) throw new Error('Server nicht erreichbar');
    const data = await me.json();
    Object.assign(state, { user: data.user, suppliers: data.suppliers, whatsapp: data.whatsapp, ki: data.ki });
    if (data.user.must_change) return renderPasswordChange(true);
    await loadLists().catch(() => {});
    renderShell();
    cacheProducts();
    flushQueue();
  } catch {
    // Ohne Netz, aber mit bekanntem Benutzer: Scannen und Buchen in den Puffer weiter möglich
    const last = store.get('sp_lastuser');
    if (last && !navigator.onLine) { state.user = last; renderShell(); toast('Offline – Buchungen werden gespeichert und später gesendet.'); return; }
    renderLogin();
  }
}

function renderLogin(msg = '') {
  stopScanner();
  if (CFG.demo) return renderDemoLogin(msg);
  $app.innerHTML = `
  <div class="login">
    <form class="card" id="loginForm" autocomplete="on">
      <div class="brand"><img src="icon.svg" alt=""><div>StockPilot<small>Lager · Reich Haustechnik</small></div></div>
      ${msg ? `<p class="notice bad">${esc(msg)}</p>` : ''}
      <div class="field"><label for="u">Benutzername</label><input id="u" name="username" type="text" autocapitalize="none" autocomplete="username" required placeholder="vorname.nachname"></div>
      <div class="field"><label for="p">Passwort</label><input id="p" name="password" type="password" autocomplete="current-password" required></div>
      <button class="btn btn-primary btn-lg" type="submit">Anmelden</button>
      <p class="muted small center">Gleicher Zugang wie im Reich Wiki.</p>
    </form>
  </div>`;
  document.getElementById('loginForm').addEventListener('submit', async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const btn = e.target.querySelector('button[type=submit]');
    btn.disabled = true; btn.textContent = 'Melde an …';
    try {
      await auth.signIn(f.get('username'), f.get('password'));
      await boot();
    } catch (err) { renderLogin(err.message); }
  });
  document.getElementById('u').focus();
}

// Lokale Vorschau: Anmelden per Namensauswahl (ohne Passwort, nur auf dem eigenen Rechner)
function renderDemoLogin(msg = '') {
  $app.innerHTML = `
  <div class="login">
    <div class="card">
      <div class="brand"><img src="icon.svg" alt=""><div>StockPilot<small>Vorschau · Reich Haustechnik</small></div></div>
      ${msg ? `<p class="notice bad">${esc(msg)}</p>` : ''}
      <p class="muted">Lokale Vorschau mit Beispiel-Lager. Als wer möchtest du dich ansehen?</p>
      <div class="stack">${(CFG.demo || []).map(u => `<button class="btn btn-ghost btn-lg" data-demo="${esc(u.username)}">${esc(u.name)} <span class="badge">${u.role === 'chef' ? 'Chef' : 'Mitarbeiter'}</span></button>`).join('')}</div>
    </div>
  </div>`;
  $app.querySelectorAll('[data-demo]').forEach(b => b.onclick = async () => { await auth.signIn(b.dataset.demo); boot(); });
}

function renderPasswordChange(forced) {
  stopScanner();
  const html = `
    <form class="card" id="pwForm" style="max-width:440px;margin:0 auto">
      <h1>${forced ? 'Neues Passwort festlegen' : 'Passwort ändern'}</h1>
      ${forced ? `<p class="muted">Hallo ${esc(state.user?.name)}, bitte lege bei der ersten Anmeldung ein eigenes Passwort fest (mindestens 7 Zeichen). Es gilt auch fürs Reich Wiki.</p>` : '<p class="muted">Das neue Passwort gilt für StockPilot und das Reich Wiki.</p>'}
      <div class="field"><label for="neu">Neues Passwort</label><input id="neu" type="password" autocomplete="new-password" minlength="7" required></div>
      <div class="field"><label for="neu2">Neues Passwort wiederholen</label><input id="neu2" type="password" autocomplete="new-password" minlength="7" required></div>
      <p id="pwErr" class="notice bad hidden"></p>
      <button class="btn btn-primary btn-lg">Speichern</button>
    </form>`;
  if (forced) $app.innerHTML = `<div class="login">${html}<p class="center"><button class="linkbtn" id="pwLogout" type="button">Abmelden</button></p></div>`;
  else openSheet('Passwort ändern', html.replace(/<h1>.*?<\/h1>/, ''));
  document.getElementById('pwLogout')?.addEventListener('click', async () => { await auth.signOut(); state.user = null; renderLogin(); });
  document.getElementById('pwForm').addEventListener('submit', async e => {
    e.preventDefault();
    const err = document.getElementById('pwErr');
    const neu = document.getElementById('neu').value;
    if (neu !== document.getElementById('neu2').value) { err.textContent = 'Die beiden neuen Passwörter stimmen nicht überein.'; err.classList.remove('hidden'); return; }
    try {
      await auth.zugaenge('change_own_password', { password: neu });
      toast('Passwort gespeichert.');
      closeSheet();
      if (forced) boot();
    } catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); }
  });
}

// ---------- Rahmen & Navigation ----------
function navItems() {
  const items = [{ id: 'scan', label: 'Scannen', icon: ICON.scan }, { id: 'lager', label: 'Lager', icon: ICON.box }];
  if (isChef()) {
    items.unshift({ id: 'start', label: 'Übersicht', icon: ICON.home });
    items.push({ id: 'nachbestellen', label: 'Nachbestellen', icon: ICON.cart }, { id: 'neu', label: 'Hinzufügen', icon: ICON.plus });
    items.push({ id: 'bestellungen', label: 'Bestellungen', icon: ICON.doc, secondary: true },
      { id: 'baustellen', label: 'Baustellen', icon: ICON.site, secondary: true },
      { id: 'inventur', label: 'Inventur', icon: ICON.count, secondary: true });
  } else if (meinFahrzeug()) {
    items.push({ id: 'fahrzeug', label: 'Mein Fahrzeug', icon: ICON.truck });
  }
  items.push({ id: 'journal', label: isChef() ? 'Journal' : 'Meine Buchungen', icon: ICON.list, secondary: isChef() });
  if (isChef()) items.push({ id: 'einstellungen', label: 'Einstellungen', icon: ICON.gear, secondary: true });
  return items;
}

function renderShell() {
  $app.innerHTML = `
  <div class="shell">
    <header class="topbar">
      <div class="brand"><img src="icon.svg" alt=""><div>StockPilot</div></div>
      <div class="spacer"></div>
      <button class="iconbtn hidden" id="offlineBadge" type="button" aria-live="polite"></button>
      ${isChef() ? `<a class="iconbtn bell" href="#meldungen" aria-label="Meldungen">🔔<span class="dot hidden" id="unread"></span></a>` : ''}
      <div class="userchip"><b>${esc(state.user.name)}</b>${isChef() ? 'Chef' : 'Mitarbeiter'}</div>
      <button class="iconbtn" id="menuBtn" aria-label="Konto">⋯</button>
    </header>
    <nav class="tabbar" id="tabbar">${navItems().map(i => `<a href="#${i.id}" data-r="${i.id}" class="${i.secondary ? 'secondary' : ''}">${i.icon}<span>${i.label}</span></a>`).join('')}</nav>
    <main id="view"></main>
    <button class="fab" id="askBtn" type="button" aria-label="Lager-Assistent fragen">${ICON.mic}<span>Fragen</span></button>
  </div>`;
  document.getElementById('askBtn').onclick = () => openAssistent();
  // Glocke: auch wenn man schon auf „Meldungen“ ist, neu laden (sonst passiert beim Tippen nichts).
  document.querySelector('.bell')?.addEventListener('click', e => {
    if (location.hash === '#meldungen') { e.preventDefault(); route(); }
  });
  setQueueBadge();
  document.getElementById('offlineBadge').onclick = () => { toast('Wird gesendet, sobald wieder Netz da ist …'); flushQueue(); };
  store.set('sp_lastuser', state.user);
  document.getElementById('menuBtn').addEventListener('click', () => {
    openSheet('Konto', `
      <p class="muted">Angemeldet als <b>${esc(state.user.name)}</b> (${esc(state.user.username)})</p>
      <div class="stack">${navItems().filter(i => i.secondary).map(i => `<a class="btn btn-ghost btn-lg menu-only" href="#${i.id}">${i.label}</a>`).join('')}
      ${isStandalone() ? '' : '<button class="btn btn-primary btn-lg" id="installBtn">📲 Als App installieren</button>'}
      <button class="btn btn-ghost btn-lg" id="pwBtn">Passwort ändern</button>
      <button class="btn btn-danger btn-lg" id="logoutBtn">Abmelden</button></div>`);
    document.querySelectorAll('#sheetBody .menu-only').forEach(a => a.addEventListener('click', () => closeSheet()));
    document.getElementById('installBtn')?.addEventListener('click', () => { closeSheet(); installApp(); });
    document.getElementById('pwBtn').onclick = () => { closeSheet(); renderPasswordChange(false); };
    document.getElementById('logoutBtn').onclick = async () => { await auth.signOut(); store.set('sp_lastuser', null); closeSheet(); state.user = null; renderLogin(); };
  });
  route();
}

window.addEventListener('hashchange', () => { if (state.user && !state.user.must_change) route(); });

async function route() {
  stopScanner();
  state.scanHandler = null;
  state.refresh = null;
  const allowed = navItems().map(i => i.id).concat(['sammeln'], isChef() ? ['meldungen', 'etiketten', 'bestellung', 'verbrauch'] : []);
  let h = location.hash.slice(1);
  const qi = h.indexOf('?');
  if (qi >= 0) {
    const hinweis = new URLSearchParams(h.slice(qi + 1)).get('hinweis');
    h = h.slice(0, qi);
    history.replaceState(null, '', '#' + h);
    if (hinweis) setTimeout(() => toast(hinweis, /fehl|abgelaufen|nicht/i.test(hinweis)), 300);
  }
  let [r, param = ''] = (h || (isChef() ? 'start' : 'scan')).split(/-(.*)/s);
  if (!allowed.includes(r)) r = 'scan';
  state.route = r;
  state.param = param;
  const navId = { bestellung: 'bestellungen', sammeln: 'scan', verbrauch: 'lager' }[r] || r;
  document.querySelectorAll('#tabbar a').forEach(a => {
    a.classList.toggle('active', a.dataset.r === navId);
    if (a.dataset.r === navId) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  const view = document.getElementById('view');
  if (!view) return;
  if (r !== 'meldungen') view.innerHTML = '<p class="muted">Lade …</p>';
  // Glocke parallel zur Ansicht aktualisieren (nicht danach), auf der Meldungsseite gar nicht.
  if (isChef() && r !== 'meldungen') refreshUnread();
  try {
    await VIEWS[r](view);
  } catch (e) {
    view.innerHTML = `<p class="notice bad">${esc(e.message)}</p>`;
  }
}

function setUnread(n) {
  const el = document.getElementById('unread');
  if (el) { el.textContent = n; el.classList.toggle('hidden', !n); }
}

async function refreshUnread() {
  try {
    const d = await api('/dashboard');
    setUnread(d.benachrichtigungen_ungelesen);
  } catch { /* egal */ }
}

// ---------- Lager-Assistent (Text und Sprache) ----------
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const BEISPIELFRAGEN = () => (isChef()
  ? ['Was muss nachbestellt werden?', 'Wo ist das Eckventil am günstigsten?', 'Wie viele Thermostatköpfe haben wir?', 'Wie hoch ist der Lagerwert?']
  : ['Wie viele Eckventile haben wir noch?', 'Wo liegt die Wilo-Pumpe?', 'Was habe ich heute entnommen?', 'Was wird knapp?']);

function vorlesen(text) {
  if (!('speechSynthesis' in window) || !store.get('sp_vorlesen', true)) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text.replace(/[„“"]/g, ''));
  u.lang = 'de-DE';
  const v = speechSynthesis.getVoices().find(x => x.lang?.startsWith('de'));
  if (v) u.voice = v;
  speechSynthesis.speak(u);
}

function openAssistent({ zuhoeren = false } = {}) {
  state.chat ||= [];
  const o = openSheet('Lager-Assistent', `
    <div class="chat" id="chatLog" aria-live="polite"></div>
    <div class="chips" id="chatChips">${BEISPIELFRAGEN().map(f => `<button type="button" class="chip" data-q="${esc(f)}">${esc(f)}</button>`).join('')}</div>
    <form class="chatbar" id="chatForm" autocomplete="off">
      ${SR ? `<button type="button" class="micbtn" id="micBtn" aria-label="Frage sprechen">${ICON.mic}</button>` : ''}
      <input id="chatIn" type="text" enterkeyhint="send" maxlength="500" placeholder="Frage stellen …" aria-label="Frage">
      <button class="btn btn-primary" type="submit">Fragen</button>
    </form>
    <label class="check small"><input type="checkbox" id="vorlesenCb" ${store.get('sp_vorlesen', true) ? 'checked' : ''}> Antworten vorlesen</label>
    <p class="muted small">${state.ki ? 'Antworten von Claude (KI) mit den aktuellen Lagerdaten.' : 'Einfache Fragen zu Bestand, Lagerort und Nachbestellung.'}${isChef() ? '' : ' Preise sieht nur der Chef.'}</p>`,
  { onClose: () => { try { state.rec?.abort(); } catch { /* */ } if ('speechSynthesis' in window) speechSynthesis.cancel(); } });
  o.querySelector('.sheet').classList.add('sheet-chat');
  const log = o.querySelector('#chatLog');
  const input = o.querySelector('#chatIn');
  const zeigen = () => {
    log.innerHTML = state.chat.length ? state.chat.map(m => `<div class="msg ${m.rolle}">${esc(m.text)}${m.treffer?.length
      ? `<div class="treffer">${m.treffer.map(t => `<button type="button" class="chip" data-p="${t.id}">${esc(t.bezeichnung)} · ${t.bestand} ${esc(t.einheit)}</button>`).join('')}</div>` : ''}</div>`).join('')
      : '<div class="msg assistent">Hallo! Frag mich etwas zum Lager – per Text oder über das Mikrofon.</div>';
    log.scrollTop = log.scrollHeight;
    log.querySelectorAll('[data-p]').forEach(b => b.onclick = () => { closeSheet(); openProduct(Number(b.dataset.p)); });
  };
  const fragen = async (frage, { gesprochen = false } = {}) => {
    frage = frage.trim();
    if (!frage) return;
    const verlauf = state.chat.slice(-6).map(m => ({ rolle: m.rolle, text: m.text }));
    state.chat.push({ rolle: 'nutzer', text: frage });
    state.chat.push({ rolle: 'assistent', text: '…', laedt: true });
    input.value = '';
    zeigen();
    log.lastElementChild?.classList.add('laedt');
    try {
      const r = await api('/assistent', { method: 'POST', body: { frage, verlauf } });
      state.chat[state.chat.length - 1] = { rolle: 'assistent', text: r.antwort, treffer: r.treffer };
      if (gesprochen || store.get('sp_vorlesen', true)) vorlesen(r.antwort);
    } catch (e) {
      state.chat[state.chat.length - 1] = { rolle: 'assistent', text: e.offline ? 'Keine Verbindung – bitte gleich nochmal fragen.' : e.message };
    }
    if (document.getElementById('chatLog') === log) zeigen();
  };
  zeigen();
  o.querySelector('#chatForm').onsubmit = e => { e.preventDefault(); fragen(input.value); };
  o.querySelectorAll('#chatChips [data-q]').forEach(b => b.onclick = () => fragen(b.dataset.q));
  o.querySelector('#vorlesenCb').onchange = e => { store.set('sp_vorlesen', e.target.checked); if (!e.target.checked) speechSynthesis?.cancel(); };
  const mic = o.querySelector('#micBtn');
  if (mic) {
    const hoeren = () => {
      if (state.rec) { state.rec.stop(); return; }
      if ('speechSynthesis' in window) speechSynthesis.cancel();
      const rec = new SR();
      rec.lang = 'de-DE'; rec.interimResults = true; rec.maxAlternatives = 1;
      let text = '';
      rec.onresult = ev => { text = [...ev.results].map(x => x[0].transcript).join(''); input.value = text; };
      rec.onerror = ev => { if (ev.error === 'not-allowed') toast('Mikrofon nicht erlaubt – bitte in den Browser-Einstellungen freigeben.', true); };
      rec.onend = () => { state.rec = null; mic.classList.remove('aktiv'); mic.setAttribute('aria-label', 'Frage sprechen'); if (text.trim()) fragen(text, { gesprochen: true }); };
      state.rec = rec;
      mic.classList.add('aktiv'); mic.setAttribute('aria-label', 'Zuhören beenden');
      try { rec.start(); } catch { state.rec = null; mic.classList.remove('aktiv'); }
    };
    mic.onclick = hoeren;
    if (zuhoeren) hoeren();
  }
  if (!zuhoeren && matchMedia('(pointer: fine)').matches) setTimeout(() => input.focus(), 60);
}

// ---------- Sheet ----------
function openSheet(title, html, { onClose } = {}) {
  closeSheet();
  const o = document.createElement('div');
  o.className = 'overlay';
  o.id = 'overlay';
  o.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}" tabindex="-1">
    <div class="sheet-head"><h2>${esc(title)}</h2><button class="close" aria-label="Schließen">×</button></div>
    <div id="sheetBody">${html}</div></div>`;
  o.addEventListener('click', e => { if (e.target === o) closeSheet(); });
  o.querySelector('.close').addEventListener('click', closeSheet);
  o._onClose = onClose;
  o._returnFocus = document.activeElement;
  document.body.appendChild(o);
  document.addEventListener('keydown', escClose);
  // Barrierefreiheit: Fokus in den Dialog, Tab bleibt im Dialog
  // (der Dialog selbst bekommt den Fokus – so springt auf dem Handy nicht ungefragt die Tastatur auf)
  setTimeout(() => (o.querySelector('.sheet [autofocus]') || o.querySelector('.sheet')).focus({ preventScroll: true }), 30);
  o.addEventListener('keydown', e => {
    if (e.key !== 'Tab') return;
    const f = [...o.querySelectorAll('button, [href], input, select, textarea')].filter(x => !x.disabled && x.offsetParent);
    if (!f.length) return;
    if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f.at(-1).focus(); }
    else if (!e.shiftKey && document.activeElement === f.at(-1)) { e.preventDefault(); f[0].focus(); }
  });
  return o;
}
function escClose(e) { if (e.key === 'Escape') closeSheet(); }
function closeSheet() {
  const o = document.getElementById('overlay');
  if (!o) return;
  document.removeEventListener('keydown', escClose);
  o.remove();
  try { o._returnFocus?.focus?.({ preventScroll: true }); } catch { /* */ }
  o._onClose?.();
}

// ---------- Darstellungshelfer ----------
function stockBar(p) {
  const max = Math.max(p.max_bestand, p.bestand, 1);
  return `<div class="stockbar ${p.unter_min ? 'low' : ''}" title="Bestand ${p.bestand} / Min ${p.min_bestand} / Max ${p.max_bestand}">
    <span style="width:${Math.min(100, (p.bestand / max) * 100)}%"></span><i style="left:${(p.min_bestand / max) * 100}%"></i></div>`;
}
function statusBadge(p) {
  if (p.bestand === 0) return '<span class="badge bad">leer</span>';
  if (p.unter_min) return '<span class="badge warn">Mindestbestand</span>';
  return '<span class="badge ok">ok</span>';
}
function offerTable(angebot) {
  if (!angebot) return '';
  return `
  <div class="table-wrap"><table>
    <thead><tr><th>Großhändler</th><th>Art.-Nr.</th><th class="num">Einzelpreis</th><th class="num">${angebot.menge} Stk.</th><th>Lieferung</th></tr></thead>
    <tbody>${angebot.offers.map(o => `
      <tr class="${o.ist_bestes ? 'best' : ''} ${!o.verfuegbar ? 'na' : ''}">
        <td>${o.ist_bestes ? '✅ ' : ''}<b>${esc(o.supplier_name)}</b></td>
        <td class="mono">${esc(o.supplier_artnr || '–')}</td>
        <td class="num">${eur(o.preis_netto)}</td>
        <td class="num">${o.verfuegbar ? eur(o.summe_netto) : '–'}</td>
        <td>${o.verfuegbar ? `${o.lieferzeit_tage} Tag(e)` : 'nicht lieferbar'}</td>
      </tr>`).join('')}</tbody>
  </table></div>
  ${angebot.best ? `<p class="muted" style="font-size:.85rem;margin:.5rem 0 0">Netto-Einkaufspreise laut Preisliste. Ersparnis ggü. teuerstem Angebot: <b>${eur(angebot.ersparnis_netto)}</b></p>` : '<p class="notice warn">Bei keinem Großhändler lieferbar oder kein Preis hinterlegt.</p>'}`;
}

// ---------- Produkt-Sheet (nach Scan oder Klick) ----------
async function openProduct(id, { fromScan = false } = {}) {
  const d = await api(`/products/${id}`);
  const p = d.product;
  const fz = meinFahrzeug();
  const modes = isChef()
    ? ['entnahme', 'rueckgabe', 'zugang', 'umbuchung', 'korrektur']
    : ['entnahme', 'rueckgabe', ...(fz ? ['umbuchung'] : [])];
  let mode = 'entnahme';
  const mehrereLager = state.lager.length > 1;
  let lagerId = Number(store.get(userKey('lager'), 1)) || 1;
  if (!state.lager.some(l => l.id === lagerId)) lagerId = 1;
  const stockIn = lid => (lid === 1 ? p.bestand : (p.lagerbestaende.find(x => x.lager_id === lid)?.bestand ?? 0));
  const fahrzeuge = p.lagerbestaende.filter(x => x.bestand > 0);

  const o = openSheet(p.bezeichnung, `
    <div class="row" style="margin-top:-.3rem">${statusBadge(p)}${p.offen_bestellt ? `<span class="badge">${p.offen_bestellt} bestellt</span>` : ''}<span class="muted">${esc(p.hersteller)} · ${esc(p.kategorie)}</span></div>
    ${p.foto ? `<img class="pfoto" src="${esc(fotoUrl(p.foto))}" alt="Foto: ${esc(p.bezeichnung)}" loading="lazy">` : ''}
    <dl class="facts">
      <div><dt>Artikelnummer</dt><dd class="mono">${esc(p.artikelnummer)}</dd></div>
      <div><dt>Werksnummer</dt><dd class="mono">${esc(p.werksnummer)}</dd></div>
      <div><dt>Bestand ${mehrereLager ? 'Hauptlager' : ''}</dt><dd><span id="pBestand">${p.bestand}</span> ${esc(p.einheit)}</dd></div>
      <div><dt>Lagerort</dt><dd>${esc(p.lagerort || '–')}</dd></div>
      ${fahrzeuge.map(f => `<div><dt>${esc(f.name)}</dt><dd>${f.bestand} ${esc(p.einheit)}</dd></div>`).join('')}
      <div><dt>Min / Max</dt><dd>${p.min_bestand} / ${p.max_bestand}</dd></div>
      <div><dt>Barcode</dt><dd class="mono">${esc(p.ean || '–')}</dd></div>
    </dl>
    ${modes.length > 1 ? `<div class="seg wrap" role="group" aria-label="Buchungsart">${modes.map(k => `<button type="button" data-m="${k}" aria-pressed="${k === mode}" class="${k === mode ? 'on' : ''}">${TYP[k].label}</button>`).join('')}</div>` : ''}
    <form id="bookForm">
      ${mehrereLager ? `<div class="field" id="lagerField"><label for="lagerSel" id="lagerLabel">Aus Lager</label>${lagerSelect('lagerSel', lagerId)}</div>` : ''}
      <div class="field hidden" id="zielField"><label for="zielSel">Nach Lager</label>${lagerSelect('zielSel', lagerId === 1 ? (fz?.id || state.lager.find(l => l.id !== 1)?.id) : 1)}</div>
      <label for="menge" id="mengeLabel">Wie viele ${esc(p.einheit)} entnimmst du?</label>
      <div class="stepper field"><button type="button" data-d="-1" aria-label="weniger">−</button>
        <input id="menge" type="number" inputmode="numeric" min="0" value="1" required>
        <button type="button" data-d="1" aria-label="mehr">+</button></div>
      <div class="field" id="bstField"><label for="bst">Baustelle / Kommission</label>${baustelleSelect('bst')}</div>
      <details class="more"><summary>Notiz hinzufügen</summary>
        <div class="field"><label for="notiz">Notiz (optional)</label><input id="notiz" type="text" maxlength="300" placeholder="z. B. Bad EG, Vorwand"></div></details>
      <p id="bookErr" class="notice bad hidden" role="alert"></p>
      <button class="btn btn-primary btn-lg" id="bookBtn">Entnahme buchen</button>
    </form>
    ${isChef() ? `
      <details class="more" id="einkauf"><summary>Einkauf, Verbrauch & Bearbeiten</summary>
        ${d.angebot ? `<h3 style="margin-top:1rem">Preisvergleich (${d.angebot.menge} ${esc(p.einheit)} bis Maximalbestand)</h3>${offerTable(d.angebot)}` : ''}
        <div class="row" style="margin-top:.8rem">${state.suppliers.map(s => `<button type="button" class="btn btn-ghost btn-sm" data-shop="${s.id}">Bei ${esc(s.name)} ansehen</button>`).join('')}</div>
        <h3 style="margin-top:1.2rem">Verbrauch</h3><div id="verbrauch" class="muted">Lade …</div>
        <div class="row" style="margin-top:1rem"><button class="btn btn-ghost btn-sm" id="editBtn">Bearbeiten / Preise / Foto</button><button class="btn btn-danger btn-sm" id="delBtn">Löschen</button></div>
      </details>` : ''}
    ${d.movements.length ? `<details class="more"><summary>Letzte Bewegungen</summary><ul class="list">${d.movements.slice(0, 8).map(m => movementItem(m)).join('')}</ul></details>` : ''}
  `, { onClose: () => { if (fromScan && state.route === 'scan') startScanner(); else if (!['scan', 'sammeln', 'inventur', 'bestellung'].includes(state.route)) route(); } });

  const menge = o.querySelector('#menge');
  const label = o.querySelector('#mengeLabel');
  const btn = o.querySelector('#bookBtn');
  const lagerSel = o.querySelector('#lagerSel');
  const zielSel = o.querySelector('#zielSel');
  wireBaustelleSelect(o.querySelector('#bst'));
  const setMode = m => {
    mode = m;
    o.querySelectorAll('.seg button').forEach(b => { b.classList.toggle('on', b.dataset.m === m); b.setAttribute('aria-pressed', b.dataset.m === m); });
    label.textContent = { entnahme: `Wie viele ${p.einheit} entnimmst du?`, rueckgabe: `Wie viele ${p.einheit} kommen zurück?`, zugang: `Wie viele ${p.einheit} kommen dazu (Wareneingang)?`,
      korrektur: 'Gezählter Bestand (Inventur)', umbuchung: `Wie viele ${p.einheit} umbuchen?` }[m];
    btn.textContent = { entnahme: 'Entnahme buchen', rueckgabe: 'Rückgabe buchen', zugang: 'Zugang buchen', korrektur: 'Bestand setzen', umbuchung: 'Umbuchen' }[m];
    o.querySelector('#bstField').classList.toggle('hidden', !['entnahme', 'rueckgabe'].includes(m));
    o.querySelector('#zielField').classList.toggle('hidden', m !== 'umbuchung');
    const ll = o.querySelector('#lagerLabel');
    if (ll) ll.textContent = { rueckgabe: 'In Lager', zugang: 'In Lager', korrektur: 'Lager' }[m] || 'Aus Lager';
    menge.value = m === 'korrektur' ? stockIn(Number(lagerSel?.value || 1)) : 1;
  };
  o.querySelectorAll('.seg button').forEach(b => b.addEventListener('click', () => setMode(b.dataset.m)));
  lagerSel?.addEventListener('change', () => { store.set(userKey('lager'), lagerSel.value); if (mode === 'korrektur') menge.value = stockIn(Number(lagerSel.value)); });
  o.querySelectorAll('.stepper button').forEach(b => b.addEventListener('click', () => {
    menge.value = Math.max(0, (Number(menge.value) || 0) + Number(b.dataset.d));
  }));
  o.querySelector('#bookForm').addEventListener('submit', async e => {
    e.preventDefault();
    btn.disabled = true;
    const err = o.querySelector('#bookErr');
    err.classList.add('hidden');
    const bst = o.querySelector('#bst').value;
    const body = {
      typ: mode, menge: Number(menge.value), notiz: o.querySelector('#notiz').value, client_id: uid(),
      lager_id: Number(lagerSel?.value || 1),
      ziel_lager_id: mode === 'umbuchung' ? Number(zielSel.value) : undefined,
      baustelle_id: ['entnahme', 'rueckgabe'].includes(mode) && bst && bst !== 'neu' ? Number(bst) : undefined,
    };
    try {
      const r = await api(`/products/${p.id}/book`, { method: 'POST', body });
      const stk = mode === 'korrektur' ? 'Bestand' : `${menge.value} ${p.einheit}`;
      const rest = r.bestand_lager != null && body.lager_id !== 1 ? `Im Fahrzeug: ${r.bestand_lager}` : `Neuer Bestand: ${r.product.bestand}`;
      toast(`✓ ${stk} ${TYP[mode].verb}. ${rest}`, false, r.movement_id && (mode !== 'korrektur' || isChef()) ? { action: 'Rückgängig', onAction: () => undoMovement(r.movement_id) } : {});
      if (r.alarm) showAlarm(r.alarm, r.product);
      else closeSheet();
      document.dispatchEvent(new Event('sp:refresh'));
    } catch (ex) {
      if (ex.offline) {
        enqueue({ path: `/products/${p.id}/book`, body, label: `${TYP[mode].label} ${menge.value} × ${p.bezeichnung}` });
        toast('Kein Netz – Buchung gespeichert, wird automatisch gesendet.');
        closeSheet();
      } else { err.textContent = ex.message; err.classList.remove('hidden'); }
    } finally { btn.disabled = false; }
  });
  o.querySelectorAll('[data-shop]').forEach(b => b.onclick = () => openShop(b.dataset.shop, { product: p }));
  o.querySelector('#einkauf')?.addEventListener('toggle', async e => {
    if (!e.target.open || e.target.dataset.loaded) return;
    e.target.dataset.loaded = '1';
    const el = o.querySelector('#verbrauch');
    try {
      const v = await api(`/products/${p.id}/verbrauch`);
      el.innerHTML = `<p style="margin:.2rem 0">${v.verbrauch} ${esc(p.einheit)} in ${v.zeitraum_tage} Tagen (≈ ${String(v.pro_woche).replace('.', ',')} pro Woche), ${v.entnahmen} Entnahmen.</p>
        ${sparkline(v.wochen)}
        ${v.vorschlag ? `<p class="notice ${v.vorschlag.weicht_ab ? 'info' : 'ok'}" style="margin-top:.5rem">Vorschlag aus dem Verbrauch: Min <b>${v.vorschlag.min_bestand}</b> / Max <b>${v.vorschlag.max_bestand}</b>
          ${v.vorschlag.weicht_ab ? `(aktuell ${p.min_bestand} / ${p.max_bestand}) <button type="button" class="btn btn-primary btn-sm" id="applyMinMax">Übernehmen</button>` : '– passt zu den aktuellen Werten.'}</p>` : `<p class="muted">${esc(v.hinweis)}</p>`}`;
      el.querySelector('#applyMinMax')?.addEventListener('click', async () => {
        await api(`/products/${p.id}`, { method: 'PATCH', body: { min_bestand: v.vorschlag.min_bestand, max_bestand: v.vorschlag.max_bestand } });
        toast('Min/Max übernommen.');
        closeSheet();
      });
    } catch (ex) { el.textContent = ex.message; }
  });
  o.querySelector('#editBtn')?.addEventListener('click', () => { closeSheet(); openEditor(p.id); });
  o.querySelector('#delBtn')?.addEventListener('click', async () => {
    if (!confirm(`„${p.bezeichnung}“ wirklich aus dem Lager löschen? Die Buchungshistorie bleibt im Journal erhalten.`)) return;
    await api(`/products/${p.id}`, { method: 'DELETE' });
    toast('Produkt gelöscht.');
    closeSheet();
    route();
  });
}

// Wochenverbrauch als Mini-Balkendiagramm
function sparkline(wochen) {
  if (!wochen?.length) return '';
  const max = Math.max(...wochen.map(w => w.menge), 1);
  return `<div class="spark" role="img" aria-label="Verbrauch je Woche: ${wochen.map(w => w.menge).join(', ')}">${wochen.map(w =>
    `<span style="height:${Math.max(4, (w.menge / max) * 100)}%" title="KW ${esc(w.woche.slice(5))}: ${w.menge}"></span>`).join('')}</div>`;
}

async function undoMovement(id) {
  try {
    const r = await api(`/movements/${id}/storno`, { method: 'POST' });
    toast(`↺ Rückgängig gemacht. Bestand: ${r.product.bestand}`);
    if (!['scan', 'sammeln'].includes(state.route)) route();
    else document.dispatchEvent(new Event('sp:refresh'));
  } catch (e) { toast(e.message, true); }
}

// Großhändler-Shop öffnen: per IDS-Connect (angemeldet, Artikel-Deeplink bzw. Suche) oder – solange
// nicht eingerichtet – die normale Shop-Webseite mit Suchbegriff im neuen Tab.
// IDS-Connect: Der Server liefert Adresse und Formularfelder, das Fenster schickt sie an den Shop.
async function idsOeffnen(idsToken, w) {
  const r = await api(`/ids/launch/${encodeURIComponent(idsToken)}`);
  const win = w && !w.closed ? w : window;
  const d = win.document;
  if (win !== window) { d.title = r.titel || 'Verbinde …'; d.body.innerHTML = '<p style="font:16px system-ui;padding:2rem">Verbinde mit dem Shop …</p>'; }
  const f = d.createElement('form');
  Object.assign(f, { method: 'post', action: r.url, enctype: 'multipart/form-data', acceptCharset: 'UTF-8' });
  for (const [k, v] of Object.entries(r.fields || {})) {
    const i = d.createElement('textarea');
    i.name = k; i.value = v; i.hidden = true;
    f.appendChild(i);
  }
  d.body.appendChild(f);
  f.submit();
}

async function openShop(supplier, { product, suchbegriff, aktion } = {}) {
  // Fenster sofort öffnen (sonst blockiert der Browser das Pop-up nach dem await)
  const w = window.open('about:blank', '_blank');
  try {
    if (!state.grosshaendler) state.grosshaendler = (await api('/grosshaendler')).grosshaendler;
    const g = state.grosshaendler.find(x => x.supplier === supplier);
    let url;
    if (g?.ids_bereit) {
      const body = { supplier, aktion: aktion || (product ? 'ADL' : suchbegriff ? 'AS' : 'WKE'), product_id: product?.id, suchbegriff };
      let start;
      try { start = await api('/ids/start', { method: 'POST', body }); } catch (e) {
        if (product && e.status === 400) start = await api('/ids/start', { method: 'POST', body: { supplier, aktion: 'AS', suchbegriff: product.werksnummer || product.bezeichnung } });
        else throw e;
      }
      return await idsOeffnen(start.ids_token, w);
    } else {
      const q = suchbegriff || (product ? `${product.werksnummer} ${product.hersteller}` : '');
      url = (await api(`/grosshaendler/${supplier}/shop-suche?q=${encodeURIComponent(q)}`)).url;
    }
    if (w) { w.opener = null; w.location.href = url; } else location.href = url;
  } catch (e) { w?.close(); toast(e.message, true); }
}

function showAlarm(alarm, product) {
  const body = document.getElementById('sheetBody');
  if (!body) return;
  const statusText = {
    gesendet: '<p class="notice ok">WhatsApp an den Chef wurde gesendet.</p>',
    simuliert: '<p class="notice info">WhatsApp ist noch nicht verbunden – die Nachricht wurde in StockPilot gespeichert (Meldungen).</p>',
    'keine Nummer': '<p class="notice warn">Für den Chef ist noch keine WhatsApp-Nummer eingetragen – die Meldung steht in StockPilot.</p>',
    fehler: `<p class="notice bad">WhatsApp-Versand fehlgeschlagen: ${esc(alarm.fehler || '')}</p>`,
  }[alarm.status] || '';
  body.innerHTML = `
    <p class="notice warn"><b>Mindestbestand erreicht:</b> ${esc(product.bezeichnung)} – noch ${product.bestand} ${esc(product.einheit)}.</p>
    ${isChef() ? `${statusText}<h3>Nachricht an den Chef</h3><div class="waprev">${esc(alarm.nachricht)}</div>${alarm.angebot ? `<h3 style="margin-top:1rem">Preisvergleich</h3>${offerTable(alarm.angebot)}` : ''}
      <a class="btn btn-ghost btn-lg" style="margin-top:1rem" href="#nachbestellen" id="toReorder">Zur Nachbestellliste</a>`
      : '<p class="notice ok">Der Chef wurde automatisch benachrichtigt und bekommt das günstigste Angebot der Großhändler. Du musst nichts weiter tun.</p>'}
    <button class="btn btn-primary btn-lg" style="margin-top:1rem" id="okBtn">Verstanden</button>`;
  document.getElementById('okBtn').onclick = closeSheet;
  document.getElementById('toReorder')?.addEventListener('click', () => closeSheet());
}

// Darf der angemeldete Benutzer diese Buchung rückgängig machen? (Server prüft ohnehin.)
function canUndo(m) {
  if (m.storniert || !['entnahme', 'zugang', 'rueckgabe', 'umbuchung', 'korrektur'].includes(m.typ) || m.bestellung_id) return false;
  if (isChef()) return true;
  const alt = (Date.now() - Date.parse(m.created_at.replace(' ', 'T') + 'Z')) / 60000;
  return m.user_id === state.user.id && alt <= 15 && ['entnahme', 'rueckgabe', 'umbuchung'].includes(m.typ);
}

function movementItem(m, { undo = false } = {}) {
  const t = TYP[m.typ] || { label: m.typ, sign: '' };
  const wo = m.typ === 'umbuchung' ? `${esc(m.lager_name || '')} → ${esc(m.ziel_lager_name || '')}` : (m.lager_id && m.lager_id !== 1 ? esc(m.lager_name || '') : '');
  return `<li class="item ${m.storniert ? 'storniert' : ''}"><div><div class="title">${esc(t.label)} · ${esc(m.produkt_text)}</div>
    <div class="meta">${dt(m.created_at)} · ${esc(m.user_name)}${m.baustelle_name ? ` · 🏗 ${esc(m.baustelle_name)}` : ''}${wo ? ` · ${wo}` : ''}${m.notiz ? ` · ${esc(m.notiz)}` : ''}${m.storniert ? ' · <b>rückgängig gemacht</b>' : ''}</div>
    ${undo && canUndo(m) ? `<button type="button" class="btn btn-ghost btn-sm undo" data-undo="${m.id}">↺ Rückgängig</button>` : ''}</div>
    <div class="qty">${t.sign}${Math.abs(m.menge)}${m.bestand_nach != null ? `<small>Bestand ${m.bestand_nach}</small>` : ''}</div></li>`;
}
function wireUndo(root) {
  root.querySelectorAll('[data-undo]').forEach(b => b.onclick = async () => {
    if (!confirm('Diese Buchung rückgängig machen?')) return;
    await undoMovement(b.dataset.undo);
    if (['scan', 'sammeln'].includes(state.route)) route();
  });
}

// ---------- Scanner ----------
async function lookupCode(code) {
  code = String(code).trim();
  if (!code) return;
  try {
    const r = await api(`/products/lookup?code=${encodeURIComponent(code)}`);
    if (navigator.vibrate) navigator.vibrate(60);
    stopScanner();
    await openProduct(r.product.id, { fromScan: true });
  } catch (e) {
    if (e.offline) {
      const p = findCached(code);
      stopScanner();
      if (p) return openOfflineBooking(p);
      return toast('Kein Netz und Artikel nicht im Offline-Speicher. Bitte später erneut scannen.', true);
    }
    if (e.status === 404) {
      stopScanner();
      openSheet('Unbekannter Code', `
        <p>Der Code <b class="mono">${esc(code)}</b> ist keinem Produkt im Lager zugeordnet.</p>
        ${isChef() ? `<div class="stack"><a class="btn btn-primary btn-lg" href="#neu" id="newWithCode">Neues Produkt mit diesem Code anlegen</a>
          <button class="btn btn-ghost btn-lg" id="assignBtn">Code einem vorhandenen Produkt zuordnen</button></div>`
          : '<p class="muted">Bitte den Artikel über „Lager“ suchen oder dem Chef Bescheid geben, damit er den Barcode zuordnet.</p>'}`,
        { onClose: () => { if (state.route === 'scan') startScanner(); } });
      document.getElementById('newWithCode')?.addEventListener('click', () => { state.pendingEan = code; closeSheet(); });
      document.getElementById('assignBtn')?.addEventListener('click', () => assignCode(code));
    } else toast(e.message, true);
  }
}

function findCached(code) {
  const c = String(code).trim();
  return (store.get('sp_products', []) || []).find(p => p.ean === c || p.artikelnummer === c || p.werksnummer === c) || null;
}

// Buchen ohne Netz: nur Entnahme/Rückgabe, kommt in den Puffer
function openOfflineBooking(p) {
  const o = openSheet(p.bezeichnung, `
    <p class="notice warn">Kein Netz. Die Buchung wird auf dem Handy gespeichert und automatisch gesendet, sobald wieder Verbindung besteht.</p>
    <p class="muted mono">Art. ${esc(p.artikelnummer)} · Werk ${esc(p.werksnummer)}</p>
    <div class="seg" role="group" aria-label="Buchungsart"><button type="button" data-m="entnahme" class="on" aria-pressed="true">Entnahme</button><button type="button" data-m="rueckgabe" aria-pressed="false">Rückgabe</button></div>
    <form id="offForm"><label for="om">Menge (${esc(p.einheit)})</label>
      <div class="stepper field"><button type="button" data-d="-1" aria-label="weniger">−</button><input id="om" type="number" inputmode="numeric" min="1" value="1"><button type="button" data-d="1" aria-label="mehr">+</button></div>
      <div class="field"><label for="obst">Baustelle</label>${baustelleSelect('obst').replace('<option value="neu">+ Neue Baustelle …</option>', '')}</div>
      <button class="btn btn-primary btn-lg">Offline speichern</button></form>`, { onClose: () => { if (state.route === 'scan') renderScanIdle(); } });
  let mode = 'entnahme';
  o.querySelectorAll('.seg button').forEach(b => b.onclick = () => { mode = b.dataset.m; o.querySelectorAll('.seg button').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b); }); });
  const m = o.querySelector('#om');
  o.querySelectorAll('.stepper button').forEach(b => b.onclick = () => { m.value = Math.max(1, (Number(m.value) || 0) + Number(b.dataset.d)); });
  o.querySelector('#offForm').onsubmit = e => {
    e.preventDefault();
    const bst = o.querySelector('#obst').value;
    const lagerId = Number(store.get(userKey('lager'), 1)) || 1;
    enqueue({ path: `/products/${p.id}/book`, label: `${TYP[mode].label} ${m.value} × ${p.bezeichnung}`,
      body: { typ: mode, menge: Number(m.value), client_id: uid(), lager_id: lagerId, baustelle_id: bst ? Number(bst) : undefined, notiz: 'offline erfasst' } });
    toast('Gespeichert – wird gesendet, sobald wieder Netz da ist.');
    closeSheet();
  };
}

async function assignCode(code) {
  const body = document.getElementById('sheetBody');
  body.innerHTML = `<p>Produkt für Code <b class="mono">${esc(code)}</b> suchen:</p>
    <input type="search" id="as" placeholder="Bezeichnung, Artikel- oder Werksnummer"><ul class="list" id="asList"></ul>`;
  const input = body.querySelector('#as');
  const list = body.querySelector('#asList');
  const search = async () => {
    const r = await api(`/products?q=${encodeURIComponent(input.value)}`);
    list.innerHTML = r.products.slice(0, 30).map(p => `<li class="item"><button class="linklike" data-id="${p.id}"><div class="title">${esc(p.bezeichnung)}</div>
      <div class="meta mono">${esc(p.artikelnummer)} · ${esc(p.werksnummer)}${p.ean ? ' · Barcode ' + esc(p.ean) : ''}</div></button><span></span></li>`).join('');
    list.querySelectorAll('button').forEach(b => b.onclick = async () => {
      try {
        await api(`/products/${b.dataset.id}`, { method: 'PATCH', body: { ean: code } });
        toast('Barcode zugeordnet.');
        closeSheet();
      } catch (e) { toast(e.message, true); }
    });
  };
  input.addEventListener('input', debounce(search, 250));
  search();
  input.focus();
}

function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

const FORMATS = ['ean_13', 'ean_8', 'code_128', 'code_39', 'upc_a', 'upc_e', 'itf', 'qr_code', 'data_matrix'];

// Kamera-Scanner. Normal: ein Scan öffnet den Artikel. continuous: Kamera bleibt an und jeder Code
// geht an onCode (Sammelentnahme, Inventur, Wareneingang).
async function startScanner({ boxId = 'scanBox', continuous = false, onCode = null } = {}) {
  const box = document.getElementById(boxId);
  if (!box) return;
  const opts = { boxId, continuous, onCode };
  stopScanner();
  if (!navigator.mediaDevices?.getUserMedia) {
    box.innerHTML = `<p class="notice warn">Die Kamera ist hier nicht verfügbar. Kamera-Scannen funktioniert nur über eine sichere Verbindung (https) – bitte den Code unten eintippen oder einen Handscanner nutzen.</p>`;
    return;
  }
  box.innerHTML = `<div class="scanner"><video id="video" playsinline muted></video><div class="frame"></div><div class="laser"></div><div class="hint">Barcode in den Rahmen halten</div></div>
    <div class="row" style="margin-top:.6rem"><button class="btn btn-ghost btn-sm" id="stopScan">Kamera aus</button><button class="btn btn-ghost btn-sm hidden" id="torch">💡 Licht</button></div>`;
  box.querySelector('#stopScan').onclick = () => { stopScanner(); renderScanIdle(opts); };
  const video = box.querySelector('#video');
  const sc = { stopped: false, stream: null, reader: null, last: '', lastAt: 0, continuous };
  state.scanner = sc;
  const found = code => {
    if (sc.stopped) return;
    const now = Date.now();
    // Derselbe Code erst nach 2,5 s wieder (sonst zählt ein ruhig gehaltener Artikel mehrfach)
    if (code === sc.last && (!continuous || now - sc.lastAt < 2500)) return;
    sc.last = code;
    sc.lastAt = now;
    if (continuous) { if (navigator.vibrate) navigator.vibrate(40); onCode(code); }
    else lookupCode(code);
  };
  try {
    let native = false;
    if ('BarcodeDetector' in window) {
      try {
        const supported = await window.BarcodeDetector.getSupportedFormats();
        native = FORMATS.some(f => supported.includes(f));
      } catch { native = false; }
    }
    if (native) {
      sc.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }, audio: false });
      if (sc.stopped) return sc.stream.getTracks().forEach(t => t.stop());
      video.srcObject = sc.stream;
      await video.play();
      setupTorch(sc);
      const supported = await window.BarcodeDetector.getSupportedFormats();
      const detector = new window.BarcodeDetector({ formats: FORMATS.filter(f => supported.includes(f)) });
      const loop = async () => {
        if (sc.stopped) return;
        try {
          const codes = await detector.detect(video);
          if (codes.length) { found(codes[0].rawValue); if (!continuous) return; }
        } catch { /* Frame übersprungen */ }
        setTimeout(loop, 120);
      };
      loop();
    } else {
      // iPhone/Safari & Firefox: ZXing als Ersatz
      await loadScript('https://cdn.jsdelivr.net/npm/@zxing/library@0.21.3/umd/index.min.js');
      if (sc.stopped) return;
      const reader = new window.ZXing.BrowserMultiFormatReader();
      sc.reader = reader;
      await reader.decodeFromConstraints({ video: { facingMode: { ideal: 'environment' } }, audio: false }, video, result => {
        if (result) found(result.getText());
      });
      sc.stream = video.srcObject;
      setupTorch(sc);
    }
  } catch (e) {
    const msg = e?.name === 'NotAllowedError' ? 'Kamera-Zugriff wurde abgelehnt. Bitte in den Browser-Einstellungen erlauben.' :
      e?.name === 'NotFoundError' ? 'Keine Kamera gefunden.' : `Kamera konnte nicht gestartet werden (${esc(e?.message || e)}).`;
    box.innerHTML = `<p class="notice warn">${msg} Du kannst den Code auch unten eintippen.</p>`;
  }
}

function setupTorch(sc) {
  const track = sc.stream?.getVideoTracks?.()[0];
  const caps = track?.getCapabilities?.();
  const btn = document.getElementById('torch');
  if (!btn || !caps?.torch) return;
  btn.classList.remove('hidden');
  let on = false;
  btn.onclick = () => { on = !on; track.applyConstraints({ advanced: [{ torch: on }] }).catch(() => {}); };
}

function stopScanner() {
  const sc = state.scanner;
  if (!sc) return;
  sc.stopped = true;
  try { sc.reader?.reset(); } catch { /* */ }
  sc.stream?.getTracks?.().forEach(t => t.stop());
  state.scanner = null;
}

function renderScanIdle(opts = {}) {
  const box = document.getElementById(opts.boxId || 'scanBox');
  if (!box) return;
  box.innerHTML = `<button class="scan-start ${opts.continuous ? 'small' : ''}" type="button">${ICON.scan}<b>Kamera starten</b><span>${opts.continuous ? 'Artikel nacheinander scannen – die Kamera bleibt an' : 'Barcode am Artikel oder Regaletikett scannen'}</span></button>`;
  box.querySelector('.scan-start').onclick = () => startScanner(opts);
}

// ---------- Ansichten ----------
const VIEWS = {
  async start(v) {
    const [d, re] = await Promise.all([api('/dashboard'), api('/reorder')]);
    const offen = re.items.filter(i => !i.bereits_bestellt);
    v.innerHTML = `
      <div class="row between"><h1>Guten Tag, ${esc(state.user.name.split(' ')[0])}</h1><a class="btn btn-primary" href="#scan">${ICON.scan.replace('<svg', '<svg width="20" height="20"')} Scannen</a></div>
      <div class="kpis" style="margin:1rem 0">
        <div class="kpi"><div class="v">${d.artikel}</div><div class="l">Artikel im Lager</div></div>
        <a class="kpi ${offen.length ? 'alert' : ''}" href="#nachbestellen"><div class="v">${offen.length}</div><div class="l">nachzubestellen</div></a>
        <a class="kpi" href="#bestellungen"><div class="v">${d.bestellungen_entwurf + d.bestellungen_freigegeben}</div><div class="l">Bestellungen zu erledigen</div></a>
        <a class="kpi" href="#bestellungen"><div class="v">${d.bestellungen_unterwegs}</div><div class="l">Bestellungen unterwegs</div></a>
        <div class="kpi"><div class="v">${eur(d.lagerwert_netto)}</div><div class="l">Lagerwert (bester EK netto)</div></div>
        <div class="kpi"><div class="v">${d.entnahmen_heute}</div><div class="l">Entnahmen heute (${d.stueck_heute} Stk.)</div></div>
      </div>
      ${!state.whatsapp ? `<p class="notice info">WhatsApp ist noch nicht verbunden. Meldungen werden in StockPilot gespeichert. <a href="#einstellungen">Einstellungen</a></p>` : ''}
      <div class="card"><div class="row between"><h2>Nachbestellen</h2><a href="#nachbestellen">Alle ${re.items.length} ansehen →</a></div>
        ${re.items.length ? `<ul class="list">${re.items.slice(0, 5).map(i => `
          <li class="item"><button class="linklike" data-id="${i.product.id}"><div class="title">${esc(i.product.bezeichnung)}</div>
            <div class="meta">Bestand ${i.product.bestand} · ${i.bereits_bestellt ? `<b>${i.product.offen_bestellt} bereits bestellt</b>` : i.angebot?.best ? `bestes Angebot <b>${esc(i.angebot.best.supplier_name)}</b> ${eur(i.angebot.best.summe_netto)} für ${i.angebot.menge} Stk.` : 'kein Angebot'}</div></button>
            ${statusBadge(i.product)}</li>`).join('')}</ul>` : '<p class="muted">Alles im grünen Bereich.</p>'}
      </div>
      <div class="card"><div class="row between"><h2>Letzte Buchungen</h2><a href="#journal">Journal →</a></div><ul class="list" id="lastMov"></ul></div>`;
    v.querySelectorAll('[data-id]').forEach(b => b.onclick = () => openProduct(b.dataset.id));
    const m = await api('/movements?limit=6');
    document.getElementById('lastMov').innerHTML = m.movements.map(x => movementItem(x)).join('') || '<li class="muted">Noch keine Buchungen.</li>';
  },

  async scan(v) {
    v.innerHTML = `
      <h1>Artikel scannen</h1>
      <p class="muted" style="margin-top:-.2rem">Scannen → Menge eingeben → buchen. Fertig.</p>
      <div id="scanBox"></div>
      <form class="card" id="manual" style="margin-top:1rem">
        <label for="code">Oder Code eintippen / Handscanner</label>
        <div class="row" style="flex-wrap:nowrap"><input id="code" type="text" inputmode="text" autocomplete="off" placeholder="Barcode, Artikel- oder Werksnummer"><button class="btn btn-primary">Suchen</button></div>
      </form>
      <a class="btn btn-ghost btn-lg" href="#sammeln" style="margin-top:1rem">🧺 Mehrere Artikel für eine Baustelle (Sammelentnahme)</a>
      <div class="card"><h2>${isChef() ? 'Letzte Buchungen' : 'Meine letzten Buchungen'}</h2><ul class="list" id="mine"></ul></div>`;
    renderScanIdle();
    if (sessionStorage.getItem('sp_autoscan') === '1') startScanner();
    v.querySelector('#manual').addEventListener('submit', e => { e.preventDefault(); lookupCode(v.querySelector('#code').value); v.querySelector('#code').value = ''; });
    const load = async () => {
      const m = await api('/movements?limit=8');
      const ul = v.querySelector('#mine');
      if (!ul) return;
      ul.innerHTML = m.movements.map(x => movementItem(x, { undo: true })).join('') || '<li class="muted">Noch keine Buchungen.</li>';
      wireUndo(ul);
    };
    state.refresh = () => load().catch(() => {});
    await load().catch(e => { if (!e.offline) throw e; v.querySelector('#mine').innerHTML = '<li class="muted">Offline – Liste nicht verfügbar.</li>'; });
  },

  // Sammelentnahme: mehrere Artikel nacheinander scannen, Menge je Artikel, einmal buchen
  async sammeln(v) {
    await loadLists();
    const KEY = userKey('sammel');
    const s = store.get(KEY, { typ: 'entnahme', items: [] });
    const save = () => store.set(KEY, s);
    v.innerHTML = `
      <div class="row between"><h1>Sammelentnahme</h1><a class="btn btn-ghost btn-sm" href="#scan">Zurück</a></div>
      <p class="muted" style="margin-top:-.2rem">Alle Artikel für eine Baustelle nacheinander scannen, Mengen prüfen, einmal buchen.</p>
      <div class="seg" role="group" aria-label="Buchungsart"><button type="button" data-t="entnahme">Entnahme</button><button type="button" data-t="rueckgabe">Rückgabe</button></div>
      <div class="card">
        <div class="form-grid">
          <div class="field"><label for="sbst">Baustelle / Kommission</label>${baustelleSelect('sbst')}</div>
          ${state.lager.length > 1 ? `<div class="field"><label for="slager">Lager</label>${lagerSelect('slager', store.get(userKey('lager'), 1))}</div>` : ''}
        </div>
        <div id="sammelScan"></div>
        <form id="sManual" class="row" style="flex-wrap:nowrap;margin-top:.6rem"><input id="scode" type="text" autocomplete="off" placeholder="Code eintippen / Handscanner" aria-label="Code"><button class="btn btn-ghost">Hinzufügen</button></form>
      </div>
      <div class="card"><h2 id="sCount"></h2><ul class="list" id="sList"></ul>
        <p id="sErr" class="notice bad hidden" role="alert"></p>
        <div class="row" style="margin-top:.8rem"><button class="btn btn-primary btn-lg" id="sBook" type="button"></button></div>
        <button class="btn btn-ghost btn-sm" id="sClear" type="button" style="margin-top:.6rem">Liste leeren</button></div>`;
    wireBaustelleSelect(v.querySelector('#sbst'));
    const draw = () => {
      v.querySelectorAll('.seg button').forEach(b => { b.classList.toggle('on', b.dataset.t === s.typ); b.setAttribute('aria-pressed', b.dataset.t === s.typ); });
      const n = s.items.reduce((a, i) => a + i.menge, 0);
      v.querySelector('#sCount').textContent = s.items.length ? `${s.items.length} Artikel, ${n} Teile` : 'Noch nichts gescannt';
      v.querySelector('#sBook').textContent = s.items.length ? `${s.items.length} Artikel ${s.typ === 'entnahme' ? 'entnehmen' : 'zurückbuchen'}` : 'Artikel scannen …';
      v.querySelector('#sBook').disabled = !s.items.length;
      v.querySelector('#sList').innerHTML = s.items.map((i, k) => `<li class="item"><div><div class="title">${esc(i.bezeichnung)}</div><div class="meta mono">Art. ${esc(i.artikelnummer)}</div></div>
        <div class="stepper mini"><button type="button" data-k="${k}" data-d="-1" aria-label="weniger ${esc(i.bezeichnung)}">−</button><input type="number" inputmode="numeric" min="0" value="${i.menge}" data-k="${k}" aria-label="Menge ${esc(i.bezeichnung)}"><button type="button" data-k="${k}" data-d="1" aria-label="mehr ${esc(i.bezeichnung)}">+</button></div></li>`).join('');
      v.querySelectorAll('#sList button').forEach(b => b.onclick = () => {
        const it = s.items[b.dataset.k];
        it.menge = Math.max(0, it.menge + Number(b.dataset.d));
        if (!it.menge) s.items.splice(b.dataset.k, 1);
        save(); draw();
      });
      v.querySelectorAll('#sList input').forEach(inp => inp.onchange = () => {
        const it = s.items[inp.dataset.k];
        it.menge = Math.max(0, Number(inp.value) || 0);
        if (!it.menge) s.items.splice(inp.dataset.k, 1);
        save(); draw();
      });
    };
    const add = async code => {
      code = String(code).trim();
      if (!code) return;
      let p;
      try { p = (await api(`/products/lookup?code=${encodeURIComponent(code)}`)).product; } catch (e) {
        if (e.offline) p = findCached(code);
        if (!p) return toast(e.status === 404 ? `Code ${code} ist keinem Artikel zugeordnet.` : e.message, true);
      }
      const it = s.items.find(i => i.product_id === p.id);
      if (it) it.menge++;
      else s.items.unshift({ product_id: p.id, bezeichnung: p.bezeichnung, artikelnummer: p.artikelnummer, einheit: p.einheit, menge: 1 });
      save(); draw();
      toast(`+1 ${p.bezeichnung}`);
    };
    state.scanHandler = add;
    renderScanIdle({ boxId: 'sammelScan', continuous: true, onCode: add });
    v.querySelectorAll('.seg button').forEach(b => b.onclick = () => { s.typ = b.dataset.t; save(); draw(); });
    v.querySelector('#sManual').onsubmit = e => { e.preventDefault(); add(v.querySelector('#scode').value); v.querySelector('#scode').value = ''; };
    v.querySelector('#sClear').onclick = () => { if (!s.items.length || confirm('Liste wirklich leeren?')) { s.items = []; save(); draw(); } };
    v.querySelector('#sBook').onclick = async () => {
      const err = v.querySelector('#sErr');
      err.classList.add('hidden');
      const bst = v.querySelector('#sbst').value;
      const body = {
        typ: s.typ, lager_id: Number(v.querySelector('#slager')?.value || 1), baustelle_id: bst && bst !== 'neu' ? Number(bst) : undefined,
        positionen: s.items.map(i => ({ product_id: i.product_id, menge: i.menge, client_id: uid() })),
      };
      v.querySelector('#sBook').disabled = true;
      try {
        const r = await api('/bookings/batch', { method: 'POST', body });
        s.items = []; save();
        toast(`✓ ${r.ergebnisse.length} Artikel gebucht.${r.alarme.length ? ` ${r.alarme.length}× Mindestbestand erreicht – der Chef wurde benachrichtigt.` : ''}`);
        draw();
      } catch (e) {
        if (e.offline) {
          // Ohne Netz: jede Position einzeln in den Puffer (jeweils mit eigener Kennung)
          for (const x of body.positionen) {
            const it = s.items.find(i => i.product_id === x.product_id);
            enqueue({ path: `/products/${x.product_id}/book`, label: `${TYP[s.typ].label} ${x.menge} × ${it.bezeichnung}`,
              body: { typ: s.typ, menge: x.menge, client_id: x.client_id, lager_id: body.lager_id, baustelle_id: body.baustelle_id } });
          }
          s.items = []; save(); draw();
          toast('Kein Netz – alles gespeichert, wird automatisch gesendet.');
        } else { err.textContent = e.message; err.classList.remove('hidden'); v.querySelector('#sBook').disabled = false; }
      }
    };
    draw();
  },

  // Fahrzeuglager des angemeldeten Monteurs
  async fahrzeug(v) {
    await loadLists();
    const fz = meinFahrzeug();
    if (!fz) { v.innerHTML = '<p class="notice info">Dir ist noch kein Fahrzeuglager zugeordnet. Das richtet der Chef unter Einstellungen ein.</p>'; return; }
    const r = await api(`/lager/${fz.id}/bestand`);
    v.innerHTML = `<h1>${esc(fz.name)}</h1>
      <p class="muted">Material im Fahrzeug. Auffüllen: Artikel scannen → „Umbuchung“ vom Hauptlager ins Fahrzeug. Verbrauch: „Entnahme“ mit Lager „${esc(fz.name)}“.</p>
      <div class="card">${r.products.length ? `<ul class="list">${r.products.map(p => `<li class="item"><button class="linklike" data-id="${p.id}"><div class="title">${esc(p.bezeichnung)}</div>
        <div class="meta mono">Art. ${esc(p.artikelnummer)} · Werk ${esc(p.werksnummer)}</div></button><div class="qty">${p.bestand_lager}<small>${esc(p.einheit)}</small></div></li>`).join('')}</ul>`
        : '<p class="muted">Das Fahrzeuglager ist leer.</p>'}</div>`;
    v.querySelectorAll('[data-id]').forEach(b => b.onclick = () => openProduct(b.dataset.id));
  },

  async lager(v) {
    await loadLists();
    const chefLager = isChef() && state.lager.length > 1;
    v.innerHTML = `
      <div class="row between"><h1>Lagerbestand</h1>${isChef() ? '<div class="row"><a class="btn btn-ghost btn-sm" href="/api/export/lagerbestand.csv">CSV-Export</a><a class="btn btn-ghost btn-sm" href="#verbrauch">Verbrauch</a><a class="btn btn-ghost btn-sm" href="#etiketten">Etiketten</a><a class="btn btn-primary btn-sm" href="#neu">+ Produkt</a></div>' : ''}</div>
      <div class="row filterbar" style="margin:.8rem 0">
        <input type="search" id="q" placeholder="Suchen: Bezeichnung, Nummer, Hersteller, Regal …" aria-label="Suchen" value="${esc(state.lagerQ || '')}">
        <select id="f" aria-label="Filter"><option value="">Alle</option><option value="unter_min">Nur Mindestbestand</option><option value="leer">Nur leer</option>${isChef() ? '<option value="ohne_barcode">Ohne Barcode</option>' : ''}</select>
        ${chefLager ? `<select id="lf" aria-label="Lager"><option value="">Hauptlager</option>${state.lager.filter(l => l.typ === 'fahrzeug').map(l => `<option value="${l.id}">${esc(l.name)}</option>`).join('')}</select>` : ''}
      </div>
      <div class="card" id="lagerList"></div>`;
    const q = v.querySelector('#q');
    const f = v.querySelector('#f');
    const lf = v.querySelector('#lf');
    const load = async () => {
      state.lagerQ = q.value;
      const list = v.querySelector('#lagerList');
      if (lf?.value) {
        const r = await api(`/lager/${lf.value}/bestand`);
        list.innerHTML = r.products.length ? `<ul class="list">${r.products.map(p => `<li class="item"><button class="linklike" data-id="${p.id}"><div class="title">${esc(p.bezeichnung)}</div>
          <div class="meta mono">Art. ${esc(p.artikelnummer)}</div></button><div class="qty">${p.bestand_lager}<small>${esc(p.einheit)}</small></div></li>`).join('')}</ul>` : '<p class="muted">Dieses Fahrzeuglager ist leer.</p>';
        list.querySelectorAll('[data-id]').forEach(b => b.onclick = () => openProduct(b.dataset.id));
        return;
      }
      const r = await api(`/products?q=${encodeURIComponent(q.value)}&filter=${f.value}`);
      if (!r.products.length) { list.innerHTML = '<p class="muted">Keine Treffer.</p>'; return; }
      if (isChef() && matchMedia('(min-width: 800px)').matches) {
        list.innerHTML = `<div class="table-wrap"><table><thead><tr><th>Bezeichnung</th><th>Art.-Nr.</th><th>Werks-Nr.</th><th>Lagerort</th><th class="num">Bestand</th><th style="width:110px">Min/Max</th><th class="num">Bester EK</th><th></th></tr></thead><tbody>
          ${r.products.map(p => `<tr><td><button class="linklike" style="all:unset;cursor:pointer;font-weight:650" data-id="${p.id}">${esc(p.bezeichnung)}</button><div class="muted" style="font-size:.8rem">${esc(p.hersteller)} · ${esc(p.kategorie)}</div></td>
            <td class="mono">${esc(p.artikelnummer)}</td><td class="mono">${esc(p.werksnummer)}</td><td>${esc(p.lagerort)}</td>
            <td class="num"><b>${p.bestand}</b></td><td>${stockBar(p)}<div class="muted" style="font-size:.75rem">${p.min_bestand} / ${p.max_bestand}</div></td>
            <td class="num">${eur(p.bester_preis)}</td><td>${statusBadge(p)}</td></tr>`).join('')}</tbody></table></div>`;
      } else {
        list.innerHTML = `<ul class="list">${r.products.map(p => `
          <li class="item"><button class="linklike" data-id="${p.id}"><div class="title">${esc(p.bezeichnung)}</div>
            <div class="meta mono">Art. ${esc(p.artikelnummer)} · Werk ${esc(p.werksnummer)}</div>
            <div class="meta">${esc(p.lagerort || '')} ${statusBadge(p)}</div></button>
            <div class="qty">${p.bestand}<small>${esc(p.einheit)}</small></div></li>`).join('')}</ul>`;
      }
      list.querySelectorAll('[data-id]').forEach(b => b.onclick = () => openProduct(b.dataset.id));
    };
    q.addEventListener('input', debounce(load, 250));
    f.addEventListener('change', load);
    lf?.addEventListener('change', () => { q.disabled = f.disabled = Boolean(lf.value); load(); });
    await load();
  },

  async nachbestellen(v) {
    const [r, g] = await Promise.all([api('/reorder'), api('/grosshaendler')]);
    state.grosshaendler = g.grosshaendler;
    const offen = r.items.filter(i => !i.bereits_bestellt && i.bestellmenge > 0);
    const bestellt = r.items.filter(i => i.bereits_bestellt);
    v.innerHTML = `
      <div class="row between"><h1>Nachbestellen</h1><a class="btn btn-ghost btn-sm" href="#bestellungen">Bestellungen →</a></div>
      <p class="muted">Artikel auf oder unter Mindestbestand. Bestellmenge = bis zum Maximalbestand (abzüglich schon Bestelltem). Das günstigste lieferbare Angebot ist vorausgewählt – du kannst Großhändler und Menge ändern.</p>
      ${offen.length ? `
        <div class="kpis two" style="margin:1rem 0">
          <div class="kpi alert"><div class="v">${offen.length}</div><div class="l">Artikel nachbestellen</div></div>
          <div class="kpi"><div class="v">${eur(r.summe_netto)}</div><div class="l">Summe beste Angebote (netto)</div></div></div>
        <form id="reForm">
        ${offen.map(i => `
          <div class="card reitem">
            <div class="row between" style="align-items:flex-start;flex-wrap:nowrap">
              <label class="check"><input type="checkbox" name="sel" value="${i.product.id}" checked aria-label="${esc(i.product.bezeichnung)} bestellen"></label>
              <div style="flex:1;min-width:0"><h2 style="margin:0;font-size:1.05rem">${esc(i.product.bezeichnung)}</h2>
                <div class="muted mono" style="font-size:.82rem">Art. ${esc(i.product.artikelnummer)} · Werk ${esc(i.product.werksnummer)}</div></div>
              ${statusBadge(i.product)}</div>
            <div class="form-grid" style="margin-top:.6rem">
              <div class="field"><label for="m${i.product.id}">Menge (Bestand ${i.product.bestand} → ${i.product.max_bestand})</label><input id="m${i.product.id}" type="number" min="1" inputmode="numeric" value="${i.bestellmenge}" data-menge="${i.product.id}"></div>
              <div class="field"><label for="s${i.product.id}">Großhändler</label><select id="s${i.product.id}" data-sup="${i.product.id}">${i.angebot.offers.map(o => `<option value="${o.supplier}" ${o.ist_bestes ? 'selected' : ''} ${!o.verfuegbar ? 'disabled' : ''}>${esc(o.supplier_name)} – ${o.verfuegbar ? eur(o.preis_netto) : 'nicht lieferbar'}${o.ist_bestes ? ' ✓ bestes' : ''}</option>`).join('')}</select></div>
            </div>
            <details class="more"><summary>Preisvergleich aller vier</summary>${offerTable(i.angebot)}
              <div class="row" style="margin-top:.6rem">${state.suppliers.map(s => `<button type="button" class="btn btn-ghost btn-sm" data-shop="${s.id}" data-pid="${i.product.id}">Bei ${esc(s.name)} ansehen</button>`).join('')}</div></details>
          </div>`).join('')}
        <div class="sticky-actions"><button class="btn btn-primary btn-lg" id="mkOrder">Bestellung vorbereiten</button></div>
        </form>` : '<div class="card"><p class="notice ok">Nichts nachzubestellen. 👍</p></div>'}
      ${bestellt.length ? `<div class="card"><h2>Schon bestellt</h2><ul class="list">${bestellt.map(i => `<li class="item"><button class="linklike" data-id="${i.product.id}"><div class="title">${esc(i.product.bezeichnung)}</div>
        <div class="meta">Bestand ${i.product.bestand} · ${i.product.offen_bestellt} unterwegs</div></button><a class="btn btn-ghost btn-sm" href="#bestellungen">Bestellungen</a></li>`).join('')}</ul></div>` : ''}`;
    v.querySelectorAll('[data-id]').forEach(b => b.onclick = () => openProduct(b.dataset.id));
    v.querySelectorAll('[data-shop]').forEach(b => b.onclick = () => {
      const i = r.items.find(x => String(x.product.id) === b.dataset.pid);
      openShop(b.dataset.shop, { product: i.product });
    });
    v.querySelector('#reForm')?.addEventListener('submit', async e => {
      e.preventDefault();
      const auswahl = [...v.querySelectorAll('input[name=sel]:checked')].map(c => ({
        product_id: Number(c.value), menge: Number(v.querySelector(`[data-menge="${c.value}"]`).value), supplier: v.querySelector(`[data-sup="${c.value}"]`).value,
      }));
      if (!auswahl.length) return toast('Bitte mindestens einen Artikel auswählen.', true);
      try {
        const res = await api('/bestellungen/vorschlag', { method: 'POST', body: { auswahl } });
        toast(`${res.bestellungen.length} Bestellung(en) vorbereitet – bitte prüfen und freigeben.`);
        location.hash = res.bestellungen.length === 1 ? `#bestellung-${res.bestellungen[0].id}` : '#bestellungen';
      } catch (ex) { toast(ex.message, true); }
    });
  },

  async bestellungen(v) {
    const [r, g] = await Promise.all([api('/bestellungen'), api('/grosshaendler')]);
    state.grosshaendler = g.grosshaendler;
    const badge = { entwurf: 'warn', freigegeben: '', gesendet: '', bestellt: '', teilgeliefert: 'warn', geliefert: 'ok', storniert: 'bad' };
    const gruppe = (titel, list) => list.length ? `<div class="card"><h2>${titel}</h2><ul class="list">${list.map(b => `
      <li class="item"><a class="linklike" href="#bestellung-${b.id}"><div class="title">${esc(b.supplier_name)} · Nr. ${b.id}</div>
        <div class="meta">${dt(b.created_at)} · ${b.anzahl} Position(en) · ${eur(b.summe_netto)}${b.quelle === 'shop' ? ' · aus dem Shop' : ''}</div></a>
        <span class="badge ${badge[b.status]}">${esc(b.status_text)}</span></li>`).join('')}</ul></div>` : '';
    const st = s => r.bestellungen.filter(b => s.includes(b.status));
    v.innerHTML = `
      <div class="row between"><h1>Bestellungen</h1><a class="btn btn-ghost btn-sm" href="#nachbestellen">← Nachbestellliste</a></div>
      <div class="card"><h2>Im Shop bestellen</h2>
        <p class="muted">Shop des Großhändlers öffnen, dort Artikel suchen und in den Warenkorb legen. Der Warenkorb kommt als Bestellung zurück in StockPilot.</p>
        <div class="row">${state.grosshaendler.map(x => `<button type="button" class="btn ${x.ids_bereit ? 'btn-primary' : 'btn-ghost'} btn-sm" data-wke="${x.supplier}">${esc(x.name)}${x.ids_bereit ? '' : ' (nur Webseite)'}</button>`).join('')}</div>
        ${state.grosshaendler.some(x => x.ids_bereit) ? '' : '<p class="notice info" style="margin-top:.8rem">Noch kein Großhändler per IDS-Connect verbunden. Zugangsdaten unter <a href="#einstellungen">Einstellungen → Großhändler</a> eintragen.</p>'}
      </div>
      ${gruppe('Zu erledigen: prüfen und freigeben', st(['entwurf']))}
      ${gruppe('Freigegeben – noch senden', st(['freigegeben', 'gesendet']))}
      ${gruppe('Bestellt – wartet auf Lieferung', st(['bestellt', 'teilgeliefert']))}
      ${gruppe('Erledigt', st(['geliefert', 'storniert']).slice(0, 15))}
      ${r.bestellungen.length ? '' : '<div class="card"><p class="muted">Noch keine Bestellungen. Unter „Nachbestellen“ werden sie aus der Liste vorbereitet.</p></div>'}`;
    v.querySelectorAll('[data-wke]').forEach(b => b.onclick = () => {
      const g2 = state.grosshaendler.find(x => x.supplier === b.dataset.wke);
      if (g2.ids_bereit) openShop(g2.supplier, { aktion: 'WKE' });
      else openShop(g2.supplier, { suchbegriff: '' });
    });
  },

  async bestellung(v) {
    const id = Number(state.param);
    const b = await api(`/bestellungen/${id}`);
    const entwurf = b.status === 'entwurf';
    const eingang = ['freigegeben', 'gesendet', 'bestellt', 'teilgeliefert'].includes(b.status);
    v.innerHTML = `
      <div class="row between noprint"><a class="btn btn-ghost btn-sm" href="#bestellungen">← Bestellungen</a>
        <div class="row"><a class="btn btn-ghost btn-sm" href="/api/export/bestellung/${b.id}.csv">CSV</a><button class="btn btn-ghost btn-sm" id="druck" type="button">Drucken / PDF</button></div></div>
      <h1 style="margin-top:.8rem">Bestellung Nr. ${b.id} · ${esc(b.supplier_name)}</h1>
      <p class="muted">Status: <b>${esc(b.status_text)}</b> · erstellt ${dt(b.created_at)} von ${esc(b.created_by)}${b.freigegeben_von ? ` · freigegeben von ${esc(b.freigegeben_von)}` : ''}${b.bestellt_at ? ` · bestellt ${dt(b.bestellt_at)}` : ''}</p>
      ${entwurf ? '<p class="notice info noprint">Bitte prüfen: Mengen anpassen, Artikel zu einem anderen Großhändler verschieben oder entfernen. Danach freigeben.</p>' : ''}
      <div class="card">
        <div class="table-wrap"><table class="bestelltab"><thead><tr><th>Artikel</th><th class="hide-sm">Art.-Nr. ${esc(b.supplier_name)}</th><th class="num">Menge</th>${eingang || b.status === 'geliefert' ? '<th class="num">Geliefert</th>' : ''}<th class="num hide-sm">EK netto</th><th class="num">Summe</th>${entwurf ? '<th class="noprint"></th>' : ''}</tr></thead><tbody>
        ${b.positionen.map(p => `<tr data-pos="${p.id}">
          <td><b>${esc(p.bezeichnung)}</b>${p.product_id ? `<div class="muted mono" style="font-size:.78rem">Werk ${esc(p.werksnummer || '')} · Bestand ${p.bestand ?? '–'}</div>` : '<div class="badge warn">nicht im Lager angelegt</div>'}<div class="muted mono show-sm" style="font-size:.78rem">Art.-Nr. ${esc(p.supplier_artnr || '–')} · ${eur(p.preis_netto)}</div></td>
          <td class="mono hide-sm">${esc(p.supplier_artnr || '–')}</td>
          <td class="num">${entwurf ? `<input type="number" min="1" inputmode="numeric" value="${p.menge}" data-menge="${p.id}" aria-label="Menge ${esc(p.bezeichnung)}" style="max-width:90px">` : `${p.menge} ${esc(p.einheit)}`}</td>
          ${eingang || b.status === 'geliefert' ? `<td class="num">${p.geliefert}</td>` : ''}
          <td class="num hide-sm">${eur(p.preis_netto)}</td><td class="num">${p.preis_netto != null ? eur(p.preis_netto * p.menge) : '–'}</td>
          ${entwurf ? `<td class="noprint"><div class="row" style="flex-wrap:nowrap">${p.product_id ? `<select data-move="${p.id}" aria-label="Großhändler für ${esc(p.bezeichnung)}">${state.suppliers.map(s => `<option value="${s.id}" ${s.id === b.supplier ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>` : ''}<button type="button" class="btn btn-danger btn-sm" data-del="${p.id}" aria-label="Entfernen">✕</button></div></td>` : ''}
        </tr>`).join('')}
        </tbody><tfoot><tr><td colspan="${entwurf ? 3 : eingang || b.status === 'geliefert' ? 4 : 3}" class="num"><b>Summe netto</b></td><td class="hide-sm"></td><td class="num"><b>${eur(b.summe_netto)}</b></td>${entwurf ? '<td></td>' : ''}</tr></tfoot></table></div>
      </div>
      <div class="card noprint" id="aktionen"></div>`;
    const akt = v.querySelector('#aktionen');
    v.querySelector('#druck').onclick = () => print();
    const reload = () => route();

    if (entwurf) {
      akt.innerHTML = `<div class="stack"><button class="btn btn-primary btn-lg" id="frei" type="button">✓ Bestellung freigeben</button>
        <button class="btn btn-danger" id="verwerfen" type="button">Entwurf löschen</button></div>`;
      v.querySelectorAll('[data-menge]').forEach(i => i.onchange = async () => {
        try { await api(`/bestellungen/${b.id}/positionen/${i.dataset.menge}`, { method: 'PATCH', body: { menge: Number(i.value) } }); reload(); } catch (e) { toast(e.message, true); }
      });
      v.querySelectorAll('[data-move]').forEach(s => s.onchange = async () => {
        try {
          const r = await api(`/bestellungen/${b.id}/positionen/${s.dataset.move}`, { method: 'PATCH', body: { supplier: s.value } });
          toast(`Zu ${state.suppliers.find(x => x.id === s.value).name} verschoben (Bestellung Nr. ${r.ziel_id}).`);
          if (r.bestellung) reload(); else location.hash = `#bestellung-${r.ziel_id}`;
        } catch (e) { toast(e.message, true); }
      });
      v.querySelectorAll('[data-del]').forEach(x => x.onclick = async () => {
        const r = await api(`/bestellungen/${b.id}/positionen/${x.dataset.del}`, { method: 'DELETE' });
        if (r.bestellung) reload(); else location.hash = '#bestellungen';
      });
      akt.querySelector('#frei').onclick = async () => {
        if (!confirm(`Bestellung bei ${b.supplier_name} über ${eur(b.summe_netto)} netto freigeben?`)) return;
        await api(`/bestellungen/${b.id}/freigeben`, { method: 'POST' });
        toast('Freigegeben. Jetzt an den Großhändler senden.');
        reload();
      };
      akt.querySelector('#verwerfen').onclick = async () => { if (confirm('Entwurf löschen?')) { await api(`/bestellungen/${b.id}`, { method: 'DELETE' }); location.hash = '#bestellungen'; } };
    } else if (['freigegeben', 'gesendet'].includes(b.status)) {
      akt.innerHTML = `<h2>An ${esc(b.supplier_name)} senden</h2>
        ${b.ids_bereit ? `<p class="muted">StockPilot öffnet den Shop von ${esc(b.supplier_name)} angemeldet und legt alle Positionen in den Warenkorb. Im Shop prüfen und bestellen – die Bestätigung kommt automatisch zurück.</p>
          <div class="stack"><button class="btn btn-primary btn-lg" id="idsSend" type="button">Per IDS-Connect an Shop senden</button>` :
          `<p class="notice info">IDS-Connect ist für ${esc(b.supplier_name)} noch nicht eingerichtet. Bestellung als Liste drucken oder herunterladen, im Shop/telefonisch bestellen und dann als bestellt markieren.</p><div class="stack">`}
          <button class="btn btn-ghost btn-lg" id="manSend" type="button">Bestellliste (CSV) + Shop öffnen</button>
          <button class="btn btn-ghost btn-lg" id="markBestellt" type="button">Als bestellt markieren</button>
          <button class="btn btn-danger" id="storno" type="button">Bestellung stornieren</button></div>
        ${b.status === 'gesendet' ? '<p class="notice warn" style="margin-top:.8rem">Der Warenkorb wurde an den Shop übergeben, die Bestellung dort aber noch nicht bestätigt.</p>' : ''}`;
      akt.querySelector('#idsSend')?.addEventListener('click', async () => {
        const w = window.open('about:blank', '_blank');
        try {
          const r = await api(`/bestellungen/${b.id}/senden`, { method: 'POST' });
          await idsOeffnen(r.ids_token, w);
          toast('Shop wird geöffnet …');
          setTimeout(reload, 1500);
        } catch (e) { w?.close(); toast(e.message, true); }
      });
      akt.querySelector('#manSend').onclick = async () => {
        const r = await api(`/bestellungen/${b.id}/senden`, { method: 'POST', body: { art: 'manuell' } });
        if (r.shop_url) window.open(r.shop_url, '_blank', 'noopener');
        downloadFile(r.csv_url);
      };
      akt.querySelector('#markBestellt').onclick = async () => { await api(`/bestellungen/${b.id}/bestellt`, { method: 'POST' }); toast('Als bestellt markiert.'); reload(); };
      akt.querySelector('#storno').onclick = async () => { if (confirm('Bestellung stornieren?')) { await api(`/bestellungen/${b.id}/stornieren`, { method: 'POST' }); reload(); } };
    }
    if (['bestellt', 'teilgeliefert'].includes(b.status) || (b.status === 'gesendet')) {
      const box = document.createElement('div');
      box.innerHTML = `<h2 style="margin-top:1rem">Wareneingang</h2>
        <p class="muted">Gelieferte Ware scannen (jeder Scan zählt +1) oder Mengen eintragen. Gebucht wird ins Hauptlager.</p>
        <div id="weScan"></div>
        <ul class="list" id="weList">${b.positionen.filter(p => p.offen > 0).map(p => `<li class="item"><div><div class="title">${esc(p.bezeichnung)}</div><div class="meta">offen ${p.offen} von ${p.menge}</div></div>
          <input type="number" min="0" inputmode="numeric" value="0" data-we="${p.id}" style="max-width:90px" aria-label="Geliefert ${esc(p.bezeichnung)}"></li>`).join('')}</ul>
        <div class="row" style="margin-top:.6rem"><button class="btn btn-ghost btn-sm" id="weAlles" type="button">Alles wie bestellt geliefert</button></div>
        <button class="btn btn-ok btn-lg" id="weBuchen" type="button" style="margin-top:.8rem">Wareneingang buchen</button>`;
      akt.appendChild(box);
      const scanWe = code => {
        code = String(code).trim();
        const p = b.positionen.find(x => x.offen > 0 && (x.ean === code || x.supplier_artnr === code || x.artikelnummer === code || x.werksnummer === code));
        if (!p) return toast(`Code ${code} gehört zu keiner offenen Position dieser Bestellung.`, true);
        const inp = box.querySelector(`[data-we="${p.id}"]`);
        inp.value = Number(inp.value) + 1;
        toast(`+1 ${p.bezeichnung} (${inp.value} von ${p.offen})`, Number(inp.value) > p.offen);
      };
      state.scanHandler = scanWe;
      renderScanIdle({ boxId: 'weScan', continuous: true, onCode: scanWe });
      box.querySelector('#weAlles').onclick = () => b.positionen.forEach(p => { const i = box.querySelector(`[data-we="${p.id}"]`); if (i) i.value = p.offen; });
      box.querySelector('#weBuchen').onclick = async () => {
        const positionen = [...box.querySelectorAll('[data-we]')].map(i => ({ id: Number(i.dataset.we), menge: Number(i.value) })).filter(x => x.menge > 0);
        if (!positionen.length) return toast('Bitte gelieferte Mengen eintragen.', true);
        try {
          const r = await api(`/bestellungen/${b.id}/wareneingang`, { method: 'POST', body: { positionen } });
          toast(r.bestellung.status === 'geliefert' ? '✓ Wareneingang gebucht – Bestellung vollständig geliefert.' : '✓ Teillieferung gebucht.');
          stopScanner();
          reload();
        } catch (e) { toast(e.message, true); }
      };
    }
    if (['geliefert', 'storniert'].includes(b.status)) akt.innerHTML = `<p class="notice ${b.status === 'geliefert' ? 'ok' : 'bad'}">${b.status === 'geliefert' ? `Vollständig geliefert${b.geliefert_at ? ' am ' + dt(b.geliefert_at) : ''}.` : 'Storniert.'}</p>`;
  },

  async baustellen(v) {
    const r = await api('/baustellen?alle=1');
    v.innerHTML = `<div class="row between"><h1>Baustellen</h1><button class="btn btn-primary btn-sm" id="neuB" type="button">+ Baustelle</button></div>
      <p class="muted">Bei jeder Entnahme kann eine Baustelle/Kommission gewählt werden. Hier siehst du, welches Material wohin ging – für Nachkalkulation und Rechnung.</p>
      <div class="card">${r.baustellen.length ? `<ul class="list">${r.baustellen.map(b => `<li class="item"><button class="linklike" data-b="${b.id}"><div class="title">${esc(b.name)} ${b.aktiv ? '' : '<span class="badge">abgeschlossen</span>'}</div>
        <div class="meta">${b.nummer ? esc(b.nummer) + ' · ' : ''}${b.buchungen} Buchung(en)${b.zuletzt ? ' · zuletzt ' + dt(b.zuletzt) : ''}</div></button><span aria-hidden="true">›</span></li>`).join('')}</ul>` : '<p class="muted">Noch keine Baustellen.</p>'}</div>`;
    v.querySelector('#neuB').onclick = async () => {
      const name = prompt('Name der Baustelle (z. B. „Müller, Bad EG“):');
      if (!name) return;
      const nummer = prompt('Auftrags-/Kommissionsnummer (optional):') || '';
      try { await api('/baustellen', { method: 'POST', body: { name, nummer } }); await loadLists(true); route(); } catch (e) { toast(e.message, true); }
    };
    v.querySelectorAll('[data-b]').forEach(btn => btn.onclick = async () => {
      const a = await api(`/baustellen/${btn.dataset.b}/auswertung`);
      const o = openSheet(a.baustelle.name, `
        <p class="muted">${a.baustelle.nummer ? 'Nr. ' + esc(a.baustelle.nummer) + ' · ' : ''}${a.mitarbeiter.map(m => `${esc(m.user_name)} (${m.buchungen})`).join(', ') || 'noch keine Buchungen'}</p>
        <div class="table-wrap"><table><thead><tr><th>Artikel</th><th class="num">Entn.</th><th class="num">Zur.</th><th class="num">Verbr.</th><th class="num">Wert</th></tr></thead><tbody>
          ${a.positionen.map(p => `<tr><td>${esc(p.bezeichnung)}<div class="muted mono" style="font-size:.75rem">${esc(p.artikelnummer || '')}</div></td><td class="num">${p.entnommen}</td><td class="num">${p.zurueck}</td><td class="num"><b>${p.verbraucht}</b></td><td class="num">${eur(p.wert_netto)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Keine Buchungen.</td></tr>'}
        </tbody><tfoot><tr><td colspan="4" class="num"><b>Material netto (bester EK)</b></td><td class="num"><b>${eur(a.summe_netto)}</b></td></tr></tfoot></table></div>
        <div class="row" style="margin-top:1rem"><a class="btn btn-ghost btn-sm" href="/api/export/baustelle/${a.baustelle.id}.csv">CSV für Rechnung</a>
          <a class="btn btn-ghost btn-sm" href="#journal" id="toJ">Buchungen ansehen</a>
          <button class="btn btn-ghost btn-sm" id="rn" type="button">Umbenennen</button>
          <button class="btn ${a.baustelle.aktiv ? 'btn-danger' : 'btn-ghost'} btn-sm" id="akt" type="button">${a.baustelle.aktiv ? 'Abschließen' : 'Wieder öffnen'}</button></div>`);
      o.querySelector('#toJ').onclick = () => { state.journalFilter = { baustelle_id: a.baustelle.id }; closeSheet(); };
      o.querySelector('#rn').onclick = async () => {
        const name = prompt('Neuer Name:', a.baustelle.name);
        if (name) { await api(`/baustellen/${a.baustelle.id}`, { method: 'PATCH', body: { name } }); await loadLists(true); closeSheet(); route(); }
      };
      o.querySelector('#akt').onclick = async () => { await api(`/baustellen/${a.baustelle.id}`, { method: 'PATCH', body: { aktiv: !a.baustelle.aktiv } }); await loadLists(true); closeSheet(); route(); };
    });
  },

  async inventur(v) {
    const r = await api('/inventuren');
    const inv = r.offen;
    if (!inv) {
      v.innerHTML = `<h1>Inventur</h1>
        <form class="card" id="invStart"><h2>Neue Inventur</h2>
          <p class="muted">StockPilot erstellt eine Zählliste. Ihr scannt bzw. tippt die gezählten Mengen ein; Differenzen werden beim Abschließen als Korrektur gebucht. Normale Buchungen laufen währenddessen weiter.</p>
          <div class="field"><label for="ib">Bereich (optional): Lagerort oder Kategorie beginnt mit …</label><input id="ib" type="text" placeholder="leer = ganzes Lager, z. B. „Regal C“ oder „Heizung“"></div>
          <button class="btn btn-primary btn-lg">Zählliste erstellen</button></form>
        ${r.abgeschlossen.length ? `<div class="card"><h2>Frühere Inventuren</h2><ul class="list">${r.abgeschlossen.map(x => `<li class="item"><div><div class="title">Inventur ${x.id}${x.bereich ? ' · ' + esc(x.bereich) : ''}</div>
          <div class="meta">${dt(x.created_at)} · ${x.status === 'abgeschlossen' ? 'abgeschlossen ' + dt(x.abgeschlossen_at) : 'verworfen'}</div></div><a class="btn btn-ghost btn-sm" href="/api/export/inventur/${x.id}.csv">CSV</a></li>`).join('')}</ul></div>` : ''}`;
      v.querySelector('#invStart').onsubmit = async e => {
        e.preventDefault();
        try { await api('/inventuren', { method: 'POST', body: { bereich: v.querySelector('#ib').value } }); route(); } catch (ex) { toast(ex.message, true); }
      };
      return;
    }
    let filter = state.invFilter || 'offen';
    v.innerHTML = `<div class="row between"><h1>Inventur ${inv.id}${inv.bereich ? ' · ' + esc(inv.bereich) : ''}</h1><a class="btn btn-ghost btn-sm" href="/api/export/inventur/${inv.id}.csv">Zählliste CSV</a></div>
      <div class="kpis" style="margin:.8rem 0"><div class="kpi"><div class="v">${inv.gezaehlt} / ${inv.gesamt}</div><div class="l">gezählt</div></div>
        <div class="kpi ${inv.differenzen ? 'alert' : ''}"><div class="v">${inv.differenzen}</div><div class="l">Differenzen</div></div>
        <div class="kpi"><div class="v">${eur(inv.differenz_wert_netto)}</div><div class="l">Wert der Differenzen</div></div></div>
      <div class="card"><div id="invScan"></div>
        <form id="invManual" class="row" style="flex-wrap:nowrap;margin-top:.6rem"><input id="icode" type="text" autocomplete="off" placeholder="Code eintippen / Handscanner" aria-label="Code"><button class="btn btn-ghost">Zählen</button></form></div>
      <div class="seg" role="group" aria-label="Anzeigen" style="margin-top:1rem">${[['offen', 'Noch zählen'], ['diff', 'Differenzen'], ['alle', 'Alle']].map(([k, l]) => `<button type="button" data-f="${k}" class="${k === filter ? 'on' : ''}" aria-pressed="${k === filter}">${l}</button>`).join('')}</div>
      <div class="card"><ul class="list" id="invList"></ul></div>
      <div class="stack"><button class="btn btn-primary btn-lg" id="invDone" type="button">Inventur abschließen und Differenzen buchen</button>
        <button class="btn btn-danger" id="invDrop" type="button">Inventur verwerfen</button></div>`;
    const draw = () => {
      const list = inv.positionen.filter(p => filter === 'alle' || (filter === 'offen' ? p.gezaehlt == null : p.differenz));
      v.querySelector('#invList').innerHTML = list.map(p => `<li class="item"><button class="linklike" data-p="${p.product_id}"><div class="title">${esc(p.bezeichnung)}</div>
        <div class="meta">${esc(p.lagerort || '')} · Art. ${esc(p.artikelnummer)}</div></button>
        <div class="qty">${p.gezaehlt ?? '–'}<small>${p.gezaehlt == null ? `Soll ${p.soll}` : p.differenz ? `<span class="${p.differenz < 0 ? 'neg' : 'pos'}">${p.differenz > 0 ? '+' : ''}${p.differenz}</span> (Soll ${p.soll})` : '✓ stimmt'}</small></div></li>`).join('') || '<li class="muted">Nichts in dieser Ansicht.</li>';
      v.querySelectorAll('[data-p]').forEach(b => b.onclick = () => zaehlen(inv.positionen.find(p => String(p.product_id) === b.dataset.p)));
    };
    const zaehlen = p => {
      const o = openSheet(p.bezeichnung, `<p class="muted">${esc(p.lagerort || '')} · Art. ${esc(p.artikelnummer)} · Werk ${esc(p.werksnummer)}</p>
        <form id="zf"><label for="zm">Gezählte Menge (${esc(p.einheit)})</label>
        <div class="stepper field"><button type="button" data-d="-1" aria-label="weniger">−</button><input id="zm" type="number" min="0" inputmode="numeric" value="${p.gezaehlt ?? p.soll}" autofocus><button type="button" data-d="1" aria-label="mehr">+</button></div>
        <p class="muted">Bestand laut System: ${p.soll}</p><button class="btn btn-primary btn-lg">Speichern</button></form>`);
      const m = o.querySelector('#zm');
      m.select?.();
      o.querySelectorAll('.stepper button').forEach(b => b.onclick = () => { m.value = Math.max(0, (Number(m.value) || 0) + Number(b.dataset.d)); });
      o.querySelector('#zf').onsubmit = async e => {
        e.preventDefault();
        const res = await api(`/inventuren/${inv.id}/positionen/${p.product_id}`, { method: 'PUT', body: { gezaehlt: Number(m.value) } });
        Object.assign(p, { gezaehlt: res.gezaehlt, soll: res.soll, differenz: res.differenz });
        closeSheet();
        toast(res.differenz ? `Differenz ${res.differenz > 0 ? '+' : ''}${res.differenz}` : '✓ stimmt');
        draw();
      };
    };
    const scan = code => {
      code = String(code).trim();
      const p = inv.positionen.find(x => x.ean === code || x.artikelnummer === code || x.werksnummer === code);
      if (!p) return toast(`Code ${code} ist nicht in dieser Zählliste.`, true);
      zaehlen(p);
    };
    state.scanHandler = scan;
    renderScanIdle({ boxId: 'invScan', continuous: true, onCode: c => { if (!document.getElementById('overlay')) scan(c); } });
    v.querySelector('#invManual').onsubmit = e => { e.preventDefault(); scan(v.querySelector('#icode').value); v.querySelector('#icode').value = ''; };
    v.querySelectorAll('[data-f]').forEach(b => b.onclick = () => { filter = state.invFilter = b.dataset.f; v.querySelectorAll('[data-f]').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b); }); draw(); });
    v.querySelector('#invDone').onclick = async () => {
      const diff = inv.positionen.filter(p => p.differenz).length;
      const offen = inv.positionen.filter(p => p.gezaehlt == null).length;
      if (!confirm(`Inventur abschließen?\n${diff} Differenz(en) werden als Korrektur gebucht.${offen ? `\n${offen} Artikel wurden nicht gezählt und bleiben unverändert.` : ''}`)) return;
      const res = await api(`/inventuren/${inv.id}/abschliessen`, { method: 'POST' });
      toast(`Inventur abgeschlossen. ${res.korrigiert} Bestand/Bestände korrigiert.`);
      stopScanner();
      route();
    };
    v.querySelector('#invDrop').onclick = async () => { if (confirm('Inventur verwerfen? Es wird nichts gebucht.')) { await api(`/inventuren/${inv.id}/verwerfen`, { method: 'POST' }); route(); } };
    draw();
  },

  async verbrauch(v) {
    v.innerHTML = '<h1>Verbrauch & Min/Max</h1><p class="muted">Lade …</p>';
    const r = await api('/verbrauch');
    const mitV = r.artikel.filter(a => a.vorschlag?.weicht_ab);
    v.innerHTML = `<div class="row between"><h1>Verbrauch & Min/Max</h1><a class="btn btn-ghost btn-sm" href="#lager">← Lager</a></div>
      <p class="muted">Verbrauch der letzten 90 Tage (Entnahmen minus Rückgaben). Vorschlag: Mindestbestand deckt Lieferzeit plus eine Woche Sicherheit, Maximalbestand zusätzlich etwa einen Monat.</p>
      ${mitV.length ? `<p class="notice info">${mitV.length} Artikel mit abweichendem Vorschlag. <button class="btn btn-primary btn-sm" id="alleUebernehmen" type="button">Alle Vorschläge übernehmen</button></p>` : ''}
      <div class="card"><div class="table-wrap"><table><thead><tr><th>Artikel</th><th class="num">Verbrauch</th><th class="num">pro Woche</th><th class="num">Min/Max jetzt</th><th class="num">Vorschlag</th><th></th></tr></thead><tbody>
      ${r.artikel.map(a => `<tr><td><button class="linklike" style="all:unset;cursor:pointer;font-weight:650" data-id="${a.product_id}">${esc(a.bezeichnung)}</button></td><td class="num">${a.verbrauch}</td><td class="num">${String(a.pro_woche).replace('.', ',')}</td>
        <td class="num">${a.min_bestand} / ${a.max_bestand}</td><td class="num">${a.vorschlag ? `<b>${a.vorschlag.min_bestand} / ${a.vorschlag.max_bestand}</b>` : '<span class="muted">–</span>'}</td>
        <td>${a.vorschlag?.weicht_ab ? `<button class="btn btn-ghost btn-sm" type="button" data-apply="${a.product_id}">Übernehmen</button>` : ''}</td></tr>`).join('')}
      </tbody></table></div></div>`;
    const apply = a => api(`/products/${a.product_id}`, { method: 'PATCH', body: { min_bestand: a.vorschlag.min_bestand, max_bestand: a.vorschlag.max_bestand } });
    v.querySelectorAll('[data-id]').forEach(b => b.onclick = () => openProduct(b.dataset.id));
    v.querySelectorAll('[data-apply]').forEach(b => b.onclick = async () => { await apply(r.artikel.find(a => String(a.product_id) === b.dataset.apply)); toast('Übernommen.'); route(); });
    v.querySelector('#alleUebernehmen')?.addEventListener('click', async () => {
      if (!confirm(`${mitV.length} Min/Max-Werte übernehmen?`)) return;
      for (const a of mitV) await apply(a);
      toast('Alle Vorschläge übernommen.');
      route();
    });
  },

  async neu(v) {
    const sup = state.suppliers;
    const pendingEan = state.pendingEan || '';
    state.pendingEan = '';
    v.innerHTML = `
      <h1>Produkt hinzufügen</h1>
      <div class="seg" style="max-width:460px"><button class="on" data-t="kat">Aus Großhändler-Katalog</button><button data-t="man">Manuell</button></div>
      <div id="kat">
        <div class="card">
          <div class="form-grid">
            <div class="field"><label for="sup">Großhändler</label><select id="sup"><option value="">Alle vier</option>${sup.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select></div>
            <div class="field"><label for="cq">Suche</label><input type="search" id="cq" placeholder="z. B. Geberit, 115.770, Thermostat"></div>
          </div>
          <p class="muted" style="font-size:.85rem;margin:0">Beim Übernehmen speichert StockPilot automatisch die Preise aller vier Großhändler für den späteren Preisvergleich.</p>
        </div>
        <div class="card" id="catList"></div>
      </div>
      <form id="man" class="card hidden">${productFormFields({ ean: pendingEan })}<button class="btn btn-primary btn-lg">Produkt anlegen</button></form>`;
    v.querySelectorAll('.seg button').forEach(b => b.onclick = () => {
      v.querySelectorAll('.seg button').forEach(x => x.classList.toggle('on', x === b));
      v.querySelector('#kat').classList.toggle('hidden', b.dataset.t !== 'kat');
      v.querySelector('#man').classList.toggle('hidden', b.dataset.t !== 'man');
    });
    if (pendingEan) v.querySelector('[data-t=man]').click();

    const load = async () => {
      const r = await api(`/catalog?q=${encodeURIComponent(v.querySelector('#cq').value)}&supplier=${v.querySelector('#sup').value}`);
      const list = v.querySelector('#catList');
      list.innerHTML = r.items.length ? `<div class="table-wrap"><table><thead><tr><th>Artikel</th><th>Großhändler</th><th>Art.-Nr.</th><th class="num">EK netto</th><th></th></tr></thead><tbody>
        ${r.items.map(c => `<tr><td><b>${esc(c.bezeichnung)}</b><div class="muted mono" style="font-size:.8rem">${esc(c.hersteller)} · Werk ${esc(c.werksnummer)}</div></td>
          <td>${esc(c.supplier_name)}</td><td class="mono">${esc(c.supplier_artnr)}</td><td class="num">${eur(c.preis_netto)}</td>
          <td>${c.im_lager_id ? '<span class="badge ok">im Lager</span>' : `<button class="btn btn-primary btn-sm" data-c="${c.id}">Übernehmen</button>`}</td></tr>`).join('')}
        </tbody></table></div>` : '<p class="muted">Keine Treffer im Katalog.</p>';
      list.querySelectorAll('[data-c]').forEach(b => b.onclick = () => {
        const c = r.items.find(x => String(x.id) === b.dataset.c);
        openSheet('Ins Lager übernehmen', `
          <p><b>${esc(c.bezeichnung)}</b><br><span class="muted">über ${esc(c.supplier_name)} · Art.-Nr. ${esc(c.supplier_artnr)} · Werk ${esc(c.werksnummer)}</span></p>
          <form id="takeForm"><div class="form-grid">
            <div class="field"><label for="tb">Anfangsbestand</label><input id="tb" type="number" min="0" value="0" inputmode="numeric"></div>
            <div class="field"><label for="tl">Lagerort</label><input id="tl" type="text" placeholder="z. B. Regal A1"></div>
            <div class="field"><label for="tmin">Mindestbestand</label><input id="tmin" type="number" min="0" value="5" inputmode="numeric"></div>
            <div class="field"><label for="tmax">Maximalbestand</label><input id="tmax" type="number" min="0" value="25" inputmode="numeric"></div>
            <div class="field full"><label for="tean">Barcode (leer = interner Barcode aus Katalog)</label><input id="tean" type="text" value="${esc(pendingEan)}"></div>
          </div><p id="takeErr" class="notice bad hidden"></p><button class="btn btn-primary btn-lg">Übernehmen</button></form>`);
        document.getElementById('takeForm').onsubmit = async e => {
          e.preventDefault();
          try {
            const res = await api('/products/from-catalog', { method: 'POST', body: {
              catalog_id: c.id, bestand: document.getElementById('tb').value, lagerort: document.getElementById('tl').value,
              min_bestand: document.getElementById('tmin').value, max_bestand: document.getElementById('tmax').value, ean: document.getElementById('tean').value,
            } });
            closeSheet();
            toast('Produkt angelegt.' + (res.alarm ? ' Mindestbestand-Meldung erstellt.' : ''));
            load();
          } catch (ex) { const el = document.getElementById('takeErr'); el.textContent = ex.message; el.classList.remove('hidden'); }
        };
      });
    };
    v.querySelector('#cq').addEventListener('input', debounce(load, 250));
    v.querySelector('#sup').addEventListener('change', load);
    load();

    v.querySelector('#man').addEventListener('submit', async e => {
      e.preventDefault();
      try {
        const res = await api('/products', { method: 'POST', body: readProductForm(e.target) });
        toast('Produkt angelegt.');
        location.hash = '#lager';
        if (res.alarm) setTimeout(() => toast('Mindestbestand-Meldung erstellt.'), 1500);
      } catch (ex) { toast(ex.message, true); }
    });
  },

  async journal(v) {
    await loadLists();
    const f = state.journalFilter || {};
    state.journalFilter = null;
    v.innerHTML = `<div class="row between"><h1>${isChef() ? 'Journal' : 'Meine Buchungen'}</h1>${isChef() ? '<a class="btn btn-ghost btn-sm" id="jcsv" href="/api/export/journal.csv">CSV-Export</a>' : ''}</div>
      <p class="muted">${isChef() ? 'Alle Lagerbewegungen aller Mitarbeiter, neueste zuerst.' : 'Deine Buchungen, neueste zuerst. Eigene Entnahmen kannst du 15 Minuten lang rückgängig machen.'}</p>
      <div class="row filterbar" style="margin:.6rem 0">
        <select id="jb" aria-label="Baustelle"><option value="">Alle Baustellen</option>${state.baustellen.map(b => `<option value="${b.id}" ${String(f.baustelle_id) === String(b.id) ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select>
        <select id="jt" aria-label="Art"><option value="">Alle Arten</option>${['entnahme', 'rueckgabe', 'zugang', 'umbuchung', 'korrektur', 'storno'].map(t => `<option value="${t}">${TYP[t].label}</option>`).join('')}</select>
      </div>
      <div class="card"><ul class="list" id="jl"></ul></div>`;
    const load = async () => {
      const qs = new URLSearchParams({ limit: 300 });
      if (v.querySelector('#jb').value) qs.set('baustelle_id', v.querySelector('#jb').value);
      if (v.querySelector('#jt').value) qs.set('typ', v.querySelector('#jt').value);
      const r = await api(`/movements?${qs}`);
      const ul = v.querySelector('#jl');
      ul.innerHTML = r.movements.map(m => movementItem(m, { undo: true })).join('') || '<li class="muted">Keine Buchungen.</li>';
      wireUndo(ul);
      const csv = v.querySelector('#jcsv');
      if (csv) { qs.delete('limit'); csv.href = `/api/export/journal.csv?${qs}`; }
    };
    v.querySelectorAll('select').forEach(s => s.onchange = load);
    await load();
  },

  async meldungen(v) {
    const st = { gesendet: ['ok', 'per WhatsApp gesendet'], simuliert: ['', 'gespeichert (WhatsApp nicht verbunden)'], 'keine Nummer': ['warn', 'keine WhatsApp-Nummer hinterlegt'], fehler: ['bad', 'Versand fehlgeschlagen'] };
    const draw = list => {
      v.innerHTML = `<h1>Meldungen</h1>
        ${list.map(n => `<div class="card"><div class="row between"><b>${dt(n.created_at)}</b><span class="badge ${st[n.status]?.[0] || ''}">${esc(st[n.status]?.[1] || n.status)}</span></div>
          ${n.fehler ? `<p class="notice bad" style="font-size:.85rem">${esc(n.fehler)}</p>` : ''}
          <div class="waprev" style="margin-top:.6rem">${esc(n.nachricht)}</div>
          ${n.product_id ? `<button class="btn btn-ghost btn-sm" style="margin-top:.6rem" data-id="${n.product_id}">Produkt öffnen</button>` : ''}</div>`).join('') || '<div class="card"><p class="muted">Noch keine Meldungen.</p></div>'}`;
      v.querySelectorAll('[data-id]').forEach(b => b.onclick = () => openProduct(b.dataset.id));
    };
    // Sofort anzeigen, was schon bekannt ist; danach frisch laden.
    if (state.meldungenCache) draw(state.meldungenCache);
    else v.innerHTML = '<h1>Meldungen</h1><div class="card"><p class="muted">Lade Meldungen …</p></div>';
    setUnread(0);
    const r = await api('/notifications');
    state.meldungenCache = r.notifications;
    if (state.route === 'meldungen') draw(r.notifications);
    // Als gelesen markieren im Hintergrund – die Ansicht wartet nicht darauf.
    if (r.notifications.some(n => !n.gelesen)) api('/notifications/read', { method: 'POST' }).catch(() => {});
  },

  async einstellungen(v) {
    const [s, u, t, g, l] = await Promise.all([api('/settings'), api('/users'), api('/tokens'), api('/grosshaendler'), api('/lager?alle=1')]);
    state.grosshaendler = g.grosshaendler;
    const mitarbeiter = u.users.filter(x => x.active);
    v.innerHTML = `
      <h1>Einstellungen</h1>
      <div class="card" id="ghCard">
        <h2>Großhändler: Zugänge und Shop</h2>
        <p class="muted">Mit den Kundenzugangsdaten öffnet StockPilot den Shop des Großhändlers per <b>IDS-Connect</b> (SHK-Standard) bereits angemeldet: Artikel suchen, Warenkorb zurückholen, freigegebene Bestellungen in den Warenkorb legen. Die IDS-Adresse und Freischaltung bekommt ihr vom Großhändler (siehe docs/GROSSHAENDLER.md). Passwörter werden verschlüsselt gespeichert und hier nie angezeigt. Nur der Chef sieht diesen Bereich.</p>
        ${g.grosshaendler.map(x => `<details class="more gh"><summary><b>${esc(x.name)}</b> <span class="badge ${x.ids_bereit ? 'ok' : ''}">${x.ids_bereit ? 'IDS-Connect aktiv' : x.shop_url ? 'nur Shop-Link' : 'nicht eingerichtet'}</span></summary>
          <form data-gh="${x.supplier}" autocomplete="off"><div class="form-grid">
            <div class="field"><label for="kn_${x.supplier}">Kundennummer</label><input id="kn_${x.supplier}" name="kundennummer" type="text" value="${esc(x.kundennummer)}" autocomplete="off"></div>
            <div class="field"><label for="bn_${x.supplier}">Benutzername</label><input id="bn_${x.supplier}" name="benutzername" type="text" value="${esc(x.benutzername)}" autocomplete="off" autocapitalize="none"></div>
            <div class="field"><label for="pw_${x.supplier}">Passwort ${x.passwort_hinterlegt ? '<span class="badge ok">hinterlegt</span>' : ''}</label><input id="pw_${x.supplier}" name="passwort" type="password" autocomplete="new-password" placeholder="${x.passwort_hinterlegt ? 'leer lassen = unverändert' : 'Passwort beim Großhändler'}"></div>
            <div class="field"><label for="iu_${x.supplier}">IDS-Connect-Adresse (vom Großhändler)</label><input id="iu_${x.supplier}" name="ids_url" type="text" inputmode="url" value="${esc(x.ids_url)}" placeholder="https://…"></div>
            <div class="field full"><label for="su_${x.supplier}">Shop-Suche (Webseite), {q} = Suchbegriff</label><input id="su_${x.supplier}" name="shop_url" type="text" inputmode="url" value="${esc(x.shop_url)}" placeholder="https://shop.beispiel.de/suche?q={q}"></div>
          </div>
          <label class="check"><input type="checkbox" name="aktiv" ${x.aktiv ? 'checked' : ''}> IDS-Connect für ${esc(x.name)} verwenden</label>
          <div class="row" style="margin-top:.8rem"><button class="btn btn-primary btn-sm">Speichern</button><button type="button" class="btn btn-ghost btn-sm" data-test="${x.supplier}">Verbindung testen</button>
            ${x.passwort_hinterlegt ? `<button type="button" class="btn btn-danger btn-sm" data-pwdel="${x.supplier}">Passwort löschen</button>` : ''}</div></form></details>`).join('')}
      </div>
      <div class="card">
        <div class="row between"><h2>Lager und Fahrzeuge</h2><button class="btn btn-primary btn-sm" id="addLager" type="button">+ Fahrzeuglager</button></div>
        <p class="muted">Jeder Monteur kann ein Fahrzeuglager haben. Material wird vom Hauptlager ins Fahrzeug umgebucht und auf der Baustelle aus dem Fahrzeug entnommen. Mindestbestand und Nachbestellung beziehen sich auf das Hauptlager.</p>
        <ul class="list">${l.lager.map(x => `<li class="item wrap"><div><div class="title">${esc(x.name)} ${x.aktiv ? '' : '<span class="badge bad">inaktiv</span>'}</div>
          <div class="meta">${x.typ === 'haupt' ? 'Hauptlager' : `Fahrzeug · ${x.user_name ? esc(x.user_name) : 'niemandem zugeordnet'}`}</div></div>
          ${x.typ === 'fahrzeug' ? `<div class="row"><select data-lu="${x.id}" aria-label="Monteur für ${esc(x.name)}"><option value="">– Monteur –</option>${mitarbeiter.map(m => `<option value="${m.id}" ${m.id === x.user_id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>
            <button class="btn btn-ghost btn-sm" type="button" data-la="${x.id}" data-on="${x.aktiv ? 0 : 1}">${x.aktiv ? 'Deaktivieren' : 'Aktivieren'}</button></div>` : ''}</li>`).join('')}</ul>
      </div>
      <form class="card" id="waForm">
        <h2>WhatsApp-Benachrichtigung</h2>
        <p class="muted">Sohel Miah bekommt eine WhatsApp, sobald ein Artikel den Mindestbestand erreicht – mit dem günstigsten Angebot der vier Großhändler.</p>
        ${s.whatsapp_api ? '<p class="notice ok">WhatsApp Business API ist verbunden.</p>' : '<p class="notice info">WhatsApp Business API ist noch nicht verbunden (Zugangsdaten in der Server-Datei .env). Bis dahin werden Meldungen hier in StockPilot gespeichert.</p>'}
        <div class="field"><label for="wa">WhatsApp-Nummer Chef (Sohel Miah)</label><input id="wa" type="tel" value="${esc(s.chef_whatsapp)}" placeholder="+49 170 1234567"></div>
        <div class="row"><button class="btn btn-primary">Speichern</button><button type="button" class="btn btn-ghost" id="waTest">Testnachricht senden</button></div>
      </form>
      <div class="card">
        <div class="row between"><h2>Benutzer</h2><button class="btn btn-primary btn-sm" id="addUser">+ Benutzer</button></div>
        <p class="muted">Dieselben Zugänge wie im Reich Wiki – ein neuer Benutzer kann sich in beiden anmelden.</p>
        <ul class="list">${u.users.map(x => `<li class="item wrap"><div><div class="title">${esc(x.name)} ${x.active ? '' : '<span class="badge bad">deaktiviert</span>'}</div>
          <div class="meta">${esc(x.username)} · ${x.role === 'chef' ? 'Chef' : 'Mitarbeiter'}${x.must_change ? ' · muss Passwort noch ändern' : ''}</div></div>
          <div class="row">${x.id !== state.user.id ? `<button class="btn btn-ghost btn-sm" data-pw="${x.id}">Passwort zurücksetzen</button><button class="btn btn-ghost btn-sm" data-act="${x.id}" data-on="${x.active ? 0 : 1}">${x.active ? 'Deaktivieren' : 'Aktivieren'}</button>` : '<span class="muted">du</span>'}</div></li>`).join('')}</ul>
      </div>
      <div class="card">
        <div class="row between"><h2>Claude-Schnittstelle (MCP)</h2><button class="btn btn-primary btn-sm" id="addToken">+ Zugang erstellen</button></div>
        <p class="muted">Damit kann Claude (Desktop-App oder Claude Code) den Lagerbestand abfragen, z. B. „Was muss ich diese Woche nachbestellen und wo ist es am günstigsten?“. Einrichtung: siehe docs/CLAUDE-SCHNITTSTELLE.md.</p>
        <ul class="list">${t.tokens.map(x => `<li class="item wrap"><div><div class="title">${esc(x.name)} <span class="badge">${x.scope === 'schreiben' ? 'lesen + buchen' : 'nur lesen'}</span></div>
          <div class="meta">erstellt ${dt(x.created_at)}${x.last_used ? ' · zuletzt genutzt ' + dt(x.last_used) : ' · noch nie genutzt'}</div></div>
          <button class="btn btn-danger btn-sm" data-tok="${x.id}">Widerrufen</button></li>`).join('') || '<li class="muted">Noch kein Zugang erstellt.</li>'}</ul>
      </div>
      <div class="card"><h2>Daten</h2><div class="row"><a class="btn btn-ghost" href="/api/export/lagerbestand.csv">Lagerbestand als CSV (Excel)</a><a class="btn btn-ghost" href="/api/export/journal.csv">Journal als CSV</a><a class="btn btn-ghost" href="#etiketten">Barcode-Etiketten drucken</a></div></div>`;

    v.querySelectorAll('form[data-gh]').forEach(f => f.onsubmit = async e => {
      e.preventDefault();
      const body = { kundennummer: f.kundennummer.value, benutzername: f.benutzername.value, ids_url: f.ids_url.value, shop_url: f.shop_url.value, aktiv: f.aktiv.checked };
      if (f.passwort.value) body.passwort = f.passwort.value;
      try {
        await api(`/grosshaendler/${f.dataset.gh}`, { method: 'PUT', body });
        f.passwort.value = '';
        state.grosshaendler = null;
        toast('Gespeichert.');
        route();
      } catch (ex) { toast(ex.message, true); }
    });
    v.querySelectorAll('[data-test]').forEach(b => b.onclick = async () => {
      b.disabled = true;
      try {
        const r = await api(`/grosshaendler/${b.dataset.test}/test`, { method: 'POST' });
        toast(r.ok ? `✓ ${r.hinweis}${r.versionen?.length ? ' IDS-Version ' + r.versionen.join(', ') : ''}` : r.hinweis, !r.ok);
      } catch (ex) { toast(ex.message, true); } finally { b.disabled = false; }
    });
    v.querySelectorAll('[data-pwdel]').forEach(b => b.onclick = async () => {
      if (!confirm('Gespeichertes Passwort löschen?')) return;
      await api(`/grosshaendler/${b.dataset.pwdel}`, { method: 'PUT', body: { passwort_loeschen: true } });
      route();
    });
    v.querySelector('#addLager').onclick = async () => {
      const name = prompt('Name des Fahrzeuglagers (z. B. „Fahrzeug Arial“ oder Kennzeichen):');
      if (!name) return;
      try { await api('/lager', { method: 'POST', body: { name } }); await loadLists(true); route(); } catch (ex) { toast(ex.message, true); }
    };
    v.querySelectorAll('[data-lu]').forEach(sel => sel.onchange = async () => {
      try { await api(`/lager/${sel.dataset.lu}`, { method: 'PATCH', body: { user_id: sel.value || null } }); await loadLists(true); toast('Gespeichert.'); } catch (ex) { toast(ex.message, true); }
    });
    v.querySelectorAll('[data-la]').forEach(b => b.onclick = async () => {
      try { await api(`/lager/${b.dataset.la}`, { method: 'PATCH', body: { aktiv: b.dataset.on === '1' } }); await loadLists(true); route(); } catch (ex) { toast(ex.message, true); }
    });

    v.querySelector('#waForm').onsubmit = async e => {
      e.preventDefault();
      try { const r = await api('/settings', { method: 'PUT', body: { chef_whatsapp: v.querySelector('#wa').value } }); v.querySelector('#wa').value = r.chef_whatsapp; toast('Gespeichert.'); }
      catch (ex) { toast(ex.message, true); }
    };
    v.querySelector('#waTest').onclick = async () => {
      const r = await api('/settings/whatsapp-test', { method: 'POST' });
      toast(r.status === 'gesendet' ? 'Testnachricht gesendet.' : r.status === 'simuliert' ? 'WhatsApp nicht verbunden – Test nur simuliert.' : (r.error || r.status), r.status === 'fehler' || r.status === 'keine Nummer');
    };
    v.querySelectorAll('[data-act]').forEach(b => b.onclick = async () => {
      try { await auth.zugaenge('update', { id: b.dataset.act, active: b.dataset.on === '1' }); route(); } catch (ex) { toast(ex.message, true); }
    });
    v.querySelectorAll('[data-pw]').forEach(b => b.onclick = () => {
      openSheet('Passwort zurücksetzen', `<form id="rp"><div class="field"><label for="np">Neues Startpasswort (mind. 7 Zeichen)</label><input id="np" type="text" minlength="7" required></div>
        <p class="muted">Der Benutzer muss es bei der nächsten Anmeldung ändern.</p><button class="btn btn-primary btn-lg">Setzen</button></form>`);
      document.getElementById('rp').onsubmit = async e => { e.preventDefault(); try { await auth.zugaenge('reset_password', { id: b.dataset.pw, password: document.getElementById('np').value }); closeSheet(); toast('Passwort gesetzt.'); route(); } catch (ex) { toast(ex.message, true); } };
    });
    v.querySelector('#addUser').onclick = () => {
      openSheet('Benutzer anlegen', `<form id="nu"><div class="field"><label for="nn">Name</label><input id="nn" type="text" required></div>
        <div class="field"><label for="nun">Benutzername</label><input id="nun" type="text" placeholder="vorname.nachname" autocapitalize="none" required></div>
        <div class="field"><label for="nr">Rolle</label><select id="nr"><option value="mitarbeiter">Mitarbeiter (scannen, entnehmen)</option><option value="chef">Chef (alles)</option></select></div>
        <div class="field"><label for="npw">Startpasswort (mind. 7 Zeichen)</label><input id="npw" type="text" minlength="7" required></div>
        <button class="btn btn-primary btn-lg">Anlegen</button></form>`);
      document.getElementById('nu').onsubmit = async e => {
        e.preventDefault();
        try {
          await auth.zugaenge('create', { display_name: nn.value, username: nun.value, role: nr.value, password: npw.value });
          closeSheet(); toast('Benutzer angelegt.'); route();
        } catch (ex) { toast(ex.message, true); }
      };
      const nn = document.getElementById('nn'), nun = document.getElementById('nun'), nr = document.getElementById('nr'), npw = document.getElementById('npw');
    };
    v.querySelector('#addToken').onclick = () => {
      openSheet('Claude-Zugang erstellen', `<form id="nt"><div class="field"><label for="tn">Name</label><input id="tn" type="text" value="Claude Desktop Sohel"></div>
        <div class="field"><label for="ts">Rechte</label><select id="ts"><option value="lesen">Nur lesen (empfohlen)</option><option value="schreiben">Lesen + Entnahme/Zugang buchen</option></select></div>
        <button class="btn btn-primary btn-lg">Erstellen</button></form>`);
      document.getElementById('nt').onsubmit = async e => {
        e.preventDefault();
        const r = await api('/tokens', { method: 'POST', body: { name: document.getElementById('tn').value, scope: document.getElementById('ts').value } });
        document.getElementById('sheetBody').innerHTML = `<p class="notice warn">Dieses Token wird <b>nur jetzt</b> angezeigt. Kopiere es in die Claude-Konfiguration (STOCKPILOT_TOKEN).</p>
          <input type="text" readonly value="${esc(r.token)}" id="tokVal" class="mono"><div class="row" style="margin-top:.8rem"><button class="btn btn-primary" id="cp">Kopieren</button></div>`;
        document.getElementById('cp').onclick = () => { navigator.clipboard?.writeText(r.token); toast('Kopiert.'); };
        document.getElementById('overlay')._onClose = () => route();
      };
    };
    v.querySelectorAll('[data-tok]').forEach(b => b.onclick = async () => { if (confirm('Zugang widerrufen? Claude kann danach nicht mehr zugreifen.')) { await api(`/tokens/${b.dataset.tok}`, { method: 'DELETE' }); route(); } });
  },

  async etiketten(v) {
    const r = await api('/products');
    const mitCode = r.products.filter(p => p.ean);
    v.innerHTML = `<div class="row between noprint"><h1>Barcode-Etiketten</h1><button class="btn btn-primary" id="print" type="button">Drucken</button></div>
      <p class="muted noprint">Für Artikel ohne Hersteller-Barcode: Etiketten ausdrucken und ans Regalfach kleben. Dann reicht ein Scan.</p>
      <div class="row filterbar noprint" style="margin:.6rem 0"><input type="search" id="lq" placeholder="Filtern: Bezeichnung, Regal …" aria-label="Etiketten filtern">
        <label class="check" style="white-space:nowrap">Anzahl je Artikel <input type="number" id="lc" min="1" max="20" value="1" style="width:70px;min-height:38px"></label></div>
      <p class="muted noprint" id="lInfo"></p>
      <div class="labels" id="labels"></div>`;
    v.querySelector('#print').onclick = () => print();
    await loadScript('https://cdn.jsdelivr.net/npm/jsbarcode@3.11.6/dist/JsBarcode.all.min.js');
    const draw = () => {
      const words = v.querySelector('#lq').value.toLowerCase().split(/\s+/).filter(Boolean);
      const n = Math.min(20, Math.max(1, Number(v.querySelector('#lc').value) || 1));
      const list = mitCode.filter(p => words.every(w => `${p.bezeichnung} ${p.artikelnummer} ${p.werksnummer} ${p.lagerort} ${p.hersteller}`.toLowerCase().includes(w)));
      v.querySelector('#lInfo').textContent = `${list.length} Artikel, ${list.length * n} Etiketten`;
      v.querySelector('#labels').innerHTML = list.flatMap(p => Array.from({ length: n }, () => `<div class="label"><div class="t">${esc(p.bezeichnung)}</div>
        <div class="n">Art. ${esc(p.artikelnummer)} · Werk ${esc(p.werksnummer)} · ${esc(p.lagerort)}</div><svg data-ean="${esc(p.ean)}"></svg></div>`)).join('');
      v.querySelectorAll('svg[data-ean]').forEach(svg => {
        try { window.JsBarcode(svg, svg.dataset.ean, { format: svg.dataset.ean.length === 13 ? 'EAN13' : 'CODE128', height: 46, fontSize: 13, margin: 2 }); }
        catch { window.JsBarcode(svg, svg.dataset.ean, { format: 'CODE128', height: 46, fontSize: 13, margin: 2 }); }
      });
    };
    v.querySelector('#lq').addEventListener('input', debounce(draw, 250));
    v.querySelector('#lc').addEventListener('change', draw);
    draw();
  },
};

// ---------- Produktformular (manuell / bearbeiten) ----------
function productFormFields(p = {}, prices = []) {
  const val = (k, d = '') => esc(p[k] ?? d);
  return `<div class="form-grid">
    <div class="field"><label for="f_quelle">Großhändler (Bezugsquelle)</label><select id="f_quelle" name="quelle_supplier">${state.suppliers.map(s => `<option value="${s.id}" ${p.quelle_supplier === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div>
    <div class="field"><label for="f_bez">Bezeichnung *</label><input id="f_bez" name="bezeichnung" type="text" required value="${val('bezeichnung')}"></div>
    <div class="field"><label for="f_art">Artikelnummer *</label><input id="f_art" name="artikelnummer" type="text" required value="${val('artikelnummer')}"></div>
    <div class="field"><label for="f_werk">Werksnummer *</label><input id="f_werk" name="werksnummer" type="text" required value="${val('werksnummer')}"></div>
    <div class="field"><label for="f_her">Hersteller</label><input id="f_her" name="hersteller" type="text" value="${val('hersteller')}"></div>
    <div class="field"><label for="f_kat">Kategorie</label><input id="f_kat" name="kategorie" type="text" list="kats" value="${val('kategorie')}"><datalist id="kats"><option>Sanitär</option><option>Heizung</option><option>Installation</option><option>Verbrauch</option><option>Klima</option></datalist></div>
    <div class="field"><label for="f_ein">Einheit</label><input id="f_ein" name="einheit" type="text" value="${val('einheit', 'Stück')}"></div>
    <div class="field"><label for="f_ean">Barcode (EAN)</label><input id="f_ean" name="ean" type="text" value="${val('ean')}"></div>
    ${p.id ? '' : `<div class="field"><label for="f_best">Anfangsbestand</label><input id="f_best" name="bestand" type="number" min="0" value="0"></div>`}
    <div class="field"><label for="f_ort">Lagerort</label><input id="f_ort" name="lagerort" type="text" value="${val('lagerort')}"></div>
    <div class="field"><label for="f_min">Mindestbestand</label><input id="f_min" name="min_bestand" type="number" min="0" value="${val('min_bestand', 5)}"></div>
    <div class="field"><label for="f_max">Maximalbestand</label><input id="f_max" name="max_bestand" type="number" min="0" value="${val('max_bestand', 25)}"></div>
  </div>
  <h3>Einkaufspreise je Großhändler (netto)</h3>
  <div class="table-wrap"><table><thead><tr><th>Großhändler</th><th>Art.-Nr. beim Großhändler</th><th>Preis €</th><th>Lieferbar</th><th>Tage</th></tr></thead><tbody>
  ${state.suppliers.map(s => { const pr = prices.find(x => x.supplier === s.id) || {}; return `<tr data-sup="${s.id}">
    <td><b>${esc(s.name)}</b></td><td><input type="text" name="sa" value="${esc(pr.supplier_artnr || '')}" aria-label="Artikelnummer ${esc(s.name)}"></td>
    <td><input type="text" inputmode="decimal" name="sp" value="${pr.preis_netto != null ? String(pr.preis_netto).replace('.', ',') : ''}" aria-label="Preis ${esc(s.name)}" style="min-width:90px"></td>
    <td><input type="checkbox" name="sv" ${pr.verfuegbar === false ? '' : 'checked'} aria-label="lieferbar ${esc(s.name)}"></td>
    <td><input type="number" name="sl" min="1" value="${pr.lieferzeit_tage ?? 1}" style="min-width:64px" aria-label="Lieferzeit ${esc(s.name)}"></td></tr>`; }).join('')}
  </tbody></table></div><div style="height:1rem"></div>`;
}

function readProductForm(form) {
  const data = Object.fromEntries(new FormData(form));
  data.preise = [...form.querySelectorAll('tr[data-sup]')].map(tr => ({
    supplier: tr.dataset.sup,
    supplier_artnr: tr.querySelector('[name=sa]').value,
    preis_netto: tr.querySelector('[name=sp]').value.trim() === '' ? null : tr.querySelector('[name=sp]').value.replace(',', '.'),
    verfuegbar: tr.querySelector('[name=sv]').checked,
    lieferzeit_tage: tr.querySelector('[name=sl]').value,
  }));
  delete data.sa; delete data.sp; delete data.sv; delete data.sl;
  return data;
}

async function openEditor(id) {
  const d = await api(`/products/${id}`);
  const p = d.product;
  const prices = d.angebot?.offers.filter(o => o.quelle !== 'kein Preis') || [];
  openSheet('Produkt bearbeiten', `
    <div class="fotobox"><div id="fotoPrev">${p.foto ? `<img class="pfoto" src="${esc(fotoUrl(p.foto))}" alt="Foto">` : '<p class="muted">Noch kein Foto.</p>'}</div>
      <div class="row"><label class="btn btn-ghost btn-sm" for="fotoIn">📷 Foto aufnehmen / wählen</label><input id="fotoIn" type="file" accept="image/*" capture="environment" class="visually-hidden">
      ${p.foto ? '<button type="button" class="btn btn-danger btn-sm" id="fotoDel">Foto entfernen</button>' : ''}</div></div>
    <form id="edForm">${productFormFields(p, prices)}<button class="btn btn-primary btn-lg">Speichern</button></form>`, { onClose: () => route() });
  document.getElementById('fotoIn').onchange = async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const bild = await shrinkImage(file, 1000);
      const r = await api(`/products/${id}/foto`, { method: 'PUT', body: { bild } });
      document.getElementById('fotoPrev').innerHTML = `<img class="pfoto" src="${esc(fotoUrl(r.foto))}" alt="Foto">`;
      toast('Foto gespeichert.');
    } catch (ex) { toast(ex.message, true); }
  };
  document.getElementById('fotoDel')?.addEventListener('click', async () => {
    await api(`/products/${id}/foto`, { method: 'DELETE' });
    document.getElementById('fotoPrev').innerHTML = '<p class="muted">Foto entfernt.</p>';
  });
  document.getElementById('edForm').onsubmit = async e => {
    e.preventDefault();
    try {
      const body = readProductForm(e.target);
      delete body.quelle_supplier;
      await api(`/products/${id}`, { method: 'PATCH', body });
      toast('Gespeichert.');
      closeSheet();
    } catch (ex) { toast(ex.message, true); }
  };
}

// Handyfoto verkleinern (spart Speicher und Datenvolumen), Ergebnis als JPEG-Data-URL
function shrinkImage(file, max) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const f = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * f);
      c.height = Math.round(img.height * f);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Das Bild konnte nicht gelesen werden.')); };
    img.src = url;
  });
}

// ---------- Als App installieren ----------
let installPrompt = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; });
window.addEventListener('appinstalled', () => { installPrompt = null; toast('StockPilot wurde als App installiert.'); });

function isStandalone() {
  return matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
}

async function installApp() {
  if (installPrompt) {
    installPrompt.prompt();
    await installPrompt.userChoice.catch(() => null);
    installPrompt = null;
    return;
  }
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  openSheet('Als App installieren', ios ? `
    <ol class="steps">
      <li>Unten in Safari auf <b>Teilen</b> tippen (Quadrat mit Pfeil nach oben, ggf. erst auf <b>⋯</b>).</li>
      <li><b>„Zum Home-Bildschirm“</b> wählen.</li>
      <li>Oben rechts auf <b>„Hinzufügen“</b> tippen.</li>
    </ol>
    <p class="muted">Danach startet StockPilot über das Symbol auf dem Home-Bildschirm wie eine normale App – im Vollbild, ohne Adressleiste.</p>` : `
    <ol class="steps">
      <li>Im Browser-Menü (<b>⋮</b> oben rechts) auf <b>„App installieren“</b> bzw. <b>„Zum Startbildschirm hinzufügen“</b> tippen.</li>
      <li>Mit <b>„Installieren“</b> bestätigen.</li>
    </ol>
    <p class="muted">Am PC (Chrome/Edge): rechts in der Adressleiste auf das Installieren-Symbol klicken.</p>`);
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}

boot();
