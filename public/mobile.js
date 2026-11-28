// Phone-friendly extras: a bottom tab bar on small screens, a connection banner, phone/desktop alerts (Web Push)
// and the optional location stamp on clock in/out. Uses window.JF helpers.
const {h, icon, api, toast, card, btn, SETTINGS, NAV, act, route} = window.JF;
const me = () => window.JF.me();

/* ---------- Bottom tab bar (phones) ---------- */
function bottomNav() {
  if (document.querySelector('.bottom-nav')) return;
  const crew = document.body.classList.contains('crew-mode');
  const items = NAV.filter(Array.isArray);
  // Office: the four places people go most from a phone. Crew: their own pages.
  const pick = crew ? items.slice(0, 3) : ['', 'schedule', 'jobs', 'comms'].map(p => items.find(i => i[0] === p)).filter(Boolean);
  const short = {Communications: 'Inbox', 'My timesheet': 'Time', 'My tasks': 'Tasks'};
  const links = pick.map(([path, ic, label]) => h('a', {href: '#/' + path, 'data-path': path}, icon(ic), h('span', {text: short[label] || label})));
  const more = h('button', {type: 'button', 'aria-label': 'More pages', onclick: () => document.getElementById('menu-btn')?.click()}, icon('menu'), h('span', {text: 'More'}));
  const bar = h('nav', {class: 'bottom-nav', 'aria-label': 'Quick'}, ...links, more);
  document.body.append(bar);
  document.body.classList.add('has-bottom-nav');
  const mark = () => {
    const path = (location.hash.replace(/^#\//, '').split(/[/?]/)[0]) || '';
    let hit = false;
    for (const a of links) { const on = a.dataset.path === path; a.classList.toggle('active', on); if (on) { a.setAttribute('aria-current', 'page'); hit = true; } else a.removeAttribute('aria-current'); }
    more.classList.toggle('active', !hit);
  };
  addEventListener('hashchange', mark); mark();
}

/* ---------- Connection banner ---------- */
// Shows when the phone loses signal; data isn't saved offline, so it says so plainly.
function connectionBanner() {
  const bar = h('div', {class: 'net-banner', role: 'status', 'aria-live': 'polite', hidden: true});
  document.body.append(bar);
  let slowTimer;
  const show = (text, kind) => { bar.textContent = text; bar.className = 'net-banner ' + kind; bar.hidden = false; };
  const update = () => {
    if (!navigator.onLine) show('You’re offline. You can look at pages already open, but changes won’t save until you reconnect.', 'off');
    else if (!bar.hidden && bar.classList.contains('off')) { show('Back online', 'on'); clearTimeout(slowTimer); slowTimer = setTimeout(() => { bar.hidden = true; }, 2500); }
  };
  addEventListener('online', update); addEventListener('offline', update); update();
  // A slow request (weak signal) shows a gentle note instead of a frozen screen.
  let pending = 0, timer;
  const orig = window.fetch.bind(window);
  window.fetch = (...args) => {
    const url = String(args[0]?.url || args[0] || '');
    if (!url.startsWith('/api/')) return orig(...args);
    pending++; clearTimeout(timer);
    timer = setTimeout(() => { if (pending && navigator.onLine) show('Weak connection — still working…', 'slow'); }, 4000);
    return orig(...args).finally(() => { pending--; if (!pending) { clearTimeout(timer); if (bar.classList.contains('slow')) bar.hidden = true; } });
  };
}

/* ---------- Location for clock in/out (only with the employee's consent) ---------- */
let locationOn = false;
export function setLocationOn(v) { locationOn = !!v; }
export function locate() {
  if (!locationOn || !navigator.geolocation) return Promise.resolve(undefined);
  return new Promise(resolve => navigator.geolocation.getCurrentPosition(
    p => resolve({lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy}),
    () => resolve(undefined), {enableHighAccuracy: true, timeout: 8000, maximumAge: 60000}));
}

/* ---------- Web Push ---------- */
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const fromB64u = s => { const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)); return Uint8Array.from(b, c => c.charCodeAt(0)); };
// serviceWorker.ready never settles if the worker isn't registered yet, so don't wait forever.
const swReady = () => Promise.race([navigator.serviceWorker.ready, new Promise((_, no) => setTimeout(() => no(new Error('The app is still installing. Reload the page and try again.')), 5000))]);
async function currentSub() { const reg = await swReady(); return reg.pushManager.getSubscription(); }
async function enablePush() {
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error(perm === 'denied' ? 'Alerts are blocked for this site. Allow notifications in your browser or phone settings, then try again.' : 'Alerts weren’t allowed.');
  const {publicKey} = await api('push/key');
  const reg = await swReady();
  const sub = await reg.pushManager.getSubscription() || await reg.pushManager.subscribe({userVisibleOnly: true, applicationServerKey: fromB64u(publicKey)});
  await api('push/subscribe', 'POST', sub.toJSON());
}
async function disablePush() {
  const sub = await currentSub();
  if (sub) { await api('push/unsubscribe', 'POST', {endpoint: sub.endpoint}); await sub.unsubscribe().catch(() => {}); }
}

async function alertsCard() {
  const body = h('div', {class: 'card-body stack'});
  const c = card('Alerts on this device', body);
  if (!pushSupported()) {
    const ios = /iPhone|iPad/.test(navigator.userAgent);
    body.append(h('p', {class: 'muted', text: ios ? 'On iPhone and iPad, add Jobfather to your Home Screen first (Share → Add to Home Screen), open it from there, then come back here to turn on alerts.' : 'This browser can’t show alerts. Try Chrome, Edge, Firefox or Safari.'}));
    return c;
  }
  const sub = await currentSub().catch(() => null);
  const on = !!sub && Notification.permission === 'granted';
  body.append(h('p', {class: 'muted', text: on ? 'This device gets an alert for new requests, payments, job changes and anything else in your notification bell (except groups you switched off below).' : 'Get an alert on this phone or computer when something needs you — even when Jobfather is closed. Free; nothing to install.'}),
    h('div', {class: 'actions'}, on
      ? [btn('Send a test alert', () => act(async () => { const r = await api('push/test', 'POST', {}); toast(r.sent ? 'Test alert sent' : 'The alert service didn’t accept it — try turning alerts off and on'); }), 'sm'),
         btn('Turn off on this device', () => act(async () => { await disablePush(); toast('Alerts off on this device'); route(); }), 'sm ghost')]
      : btn('Turn on alerts', () => act(async () => { await enablePush(); toast('Alerts on'); route(); }), 'primary', 'bell')));
  return c;
}

async function locationCard() {
  if ((me()?.featuresOff || []).includes('timesheets')) return '';
  const s = await api('time/status').catch(() => null);
  if (!s) return '';
  setLocationOn(s.locationConsent);
  const box = h('input', {type: 'checkbox', checked: s.locationConsent});
  box.onchange = () => act(async () => {
    if (box.checked && navigator.geolocation) await new Promise(res => navigator.geolocation.getCurrentPosition(res, res, {timeout: 8000}));
    const r = await api('time/location-consent', 'POST', {on: box.checked}); setLocationOn(r.locationConsent);
    toast(r.locationConsent ? 'Location will be added when you clock in or out' : 'Location off');
  });
  return card('Location when clocking in', h('div', {class: 'card-body stack'},
    h('label', {class: 'check-inline'}, box, h('span', {text: 'Add my location when I clock in or out'})),
    h('p', {class: 'cell-sub', text: 'Your choice, and you can turn it off any time. Location is taken only at the moment you tap Clock in or Clock out — never in between — and is shown to owners and office staff on your timesheet.'})));
}

const baseAccount = SETTINGS.account;
SETTINGS.account = async root => {
  await baseAccount(root);
  const grid = h('div', {class: 'grid two'}, await alertsCard(), await locationCard());
  grid.style.marginTop = '18px'; root.append(grid);
};

export function init() {
  bottomNav();
  connectionBanner();
  if (me()?.featuresOff?.includes('timesheets')) return;
  api('time/status').then(s => setLocationOn(s.locationConsent)).catch(() => {});
}
window.JFMobile = {init, locate, setLocationOn};
void toast;
