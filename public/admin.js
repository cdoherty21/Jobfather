// Settings additions: an index of every setting, quote/invoice numbering, service name and service areas,
// personal notification preferences, and the "outside your service area" flag on requests. Uses window.JF.
const {h, api, toast, field, btn, card, PAGES, SETTINGS, route, enc, act} = window.JF;
const me = () => window.JF.me();
const isOwner = () => me()?.role === 'owner';

/* ---------- Service areas ---------- */
let company = null;
const getCompany = async () => company || (company = await api('company'));
export const areaList = co => String(co?.serviceAreas || '').split(/[\n,;]+/).map(s => s.trim().toLowerCase()).filter(Boolean);
// true = inside, false = outside, null = can't tell (no areas set or nothing to compare).
export function inServiceArea(co, text) {
  const areas = areaList(co), t = String(text || '').toLowerCase();
  if (!areas.length || !t.trim()) return null;
  return areas.some(a => /^\d{5}$/.test(a) ? t.includes(a) : new RegExp('(^|[^a-z])' + a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^a-z]|$)').test(t));
}

/* ---------- Company: numbering, service name & areas ---------- */
const baseCompany = SETTINGS.company;
SETTINGS.company = async root => {
  await baseCompany(root);
  company = null;
  const co = await getCompany();
  const name = h('input', {value: co.defaultServiceName || '', maxLength: 100});
  const areas = h('textarea', {value: co.serviceAreas || '', maxLength: 2000, rows: 3, placeholder: 'Penfield, Webster, Fairport, 14526…'});
  const services = card('Services & service area', h('div', {class: 'card-body stack'},
    field('What you call your work', name, 'Used on quotes and new jobs when no line items are listed, e.g. “Junk removal services”.'),
    field('Towns or ZIP codes you serve', areas, 'One per line or separated by commas. Requests from anywhere else are flagged so you can decide before quoting.'),
    h('p', {class: 'cell-sub'}, h('span', {text: 'Business hours (used for calls, texts and automations) are under '}), h('a', {href: '#/settings/phone?s=calls', text: 'Phone → Calls & voicemail'}), h('span', {text: '.'})),
    h('div', null, btn('Save', () => act(async () => { company = await api('company', 'POST', {defaultServiceName: name.value, serviceAreas: areas.value}); toast('Saved'); }), 'primary'))));
  services.style.marginTop = '18px'; root.append(services);
  if (!isOwner()) return;
  const n = await api('numbering');
  const inp = k => h('input', {type: 'number', min: String((n[k].highest || 0) + 1), step: '1', value: n[k].next});
  const q = inp('quote'), i = inp('invoice');
  const used = k => n[k].highest ? 'Highest used so far: ' + n[k].highest + '.' : 'None issued yet.';
  const numbering = card('Quote & invoice numbers', h('div', {class: 'card-body stack'},
    h('p', {class: 'muted', text: 'Numbers go up by one for every new quote and invoice. To carry on from your old system (e.g. Jobber), set the next number here. Numbers can only move forward.'}),
    h('div', {class: 'row2'}, field('Next quote number', q, used('quote')), field('Next invoice number', i, used('invoice'))),
    h('div', null, btn('Save numbering', () => act(async () => { await api('numbering', 'POST', {quote: q.value, invoice: i.value}); toast('Numbering saved'); route(); }), 'primary'))));
  numbering.style.marginTop = '18px'; root.append(numbering);
};

/* ---------- Account: my notifications ---------- */
const baseAccount = SETTINGS.account;
SETTINGS.account = async (root, params) => {
  await baseAccount(root, params);
  const prefs = await api('account/notifications');
  const boxes = prefs.map(p => ({p, i: h('input', {type: 'checkbox', checked: p.on})}));
  const save = () => act(async () => { await api('account/notifications', 'POST', Object.fromEntries(boxes.map(({p, i}) => [p.key, i.checked]))); toast('Notification settings saved'); });
  for (const b of boxes) b.i.onchange = save;
  const c = card('My notifications', h('div', {class: 'card-body stack'}, h('p', {class: 'muted', text: 'Choose what shows up under the bell for you. This doesn’t change what clients receive.'}),
    h('div', {class: 'check-list'}, ...boxes.map(({p, i}) => h('label', {class: 'check-inline'}, i, h('span', {text: p.label}))))));
  c.style.marginTop = '18px'; root.append(c);
};

/* ---------- All settings (index) ---------- */
SETTINGS.all = async root => {
  const owner = isOwner();
  const groups = [
    ['Your business', [['Company profile, logo & document terms', '#/settings/company'], ['Quote & invoice numbering', '#/settings/company', owner], ['Services & service area', '#/settings/company'], ['Client hub (customer portal)', '#/settings/company'], ['Business hours', '#/settings/phone?s=calls', owner]]],
    ['Team', [['People, roles & access levels', '#/settings/team', owner], ['Hourly labor rates', '#/settings/team', owner], ['Timesheets', '#/time']]],
    ['Work & pricing', [['Products & services (price list)', '#/catalog'], ['Custom fields', '#/settings/fields'], ['Job checklists', '#/settings/forms'], ['Junk removal rates, trucks & item weights', '#/settings/junk']]],
    ['Communication', [['Text & email templates', '#/comms?view=templates'], ['Texting rules & consent', '#/settings/phone?s=texting', owner], ['Calls & voicemail', '#/settings/phone?s=calls', owner], ['Marketing & reviews', '#/marketing'], ['My notifications', '#/settings/account']]],
    ['Automation', [['Automations', '#/automations'], ['Tasks', '#/tasks']]],
    ['Connected apps', [['Stripe, QuickBooks, Google, website form', '#/settings/integrations']]],
    ['Security & data', [['Password & two-step sign-in', '#/settings/account'], ['Activity log (audit)', '#/settings/activity', owner], ['Download a backup', '#/settings/activity', owner], ['Phone data retention', '#/settings/phone?s=retention', owner], ['Usage & costs', '#/settings/phone?s=usage']]],
  ];
  root.append(h('div', {class: 'settings-index'}, ...groups.map(([title, items]) => card(title, h('ul', {class: 'list-plain'}, ...items.filter(([, , ok]) => ok !== false).map(([label, href]) => h('li', null, h('a', {href, text: label}))))))));
};

/* ---------- Requests: service-area flag ---------- */
const baseRequests = PAGES.requests;
PAGES.requests = async (root, id, params) => {
  await baseRequests(root, id, params);
  if (!id) return;
  const [r, co] = await Promise.all([api('requests/' + enc(id)).catch(() => null), getCompany().catch(() => null)]);
  if (!r || !co) return;
  const props = await api('properties?customer_id=' + enc(r.customer_id) + '&limit=5').catch(() => []);
  const where = [r.location, ...props.map(p => p.address)].filter(Boolean).join(' | ');
  if (inServiceArea(co, where) === false) {
    const head = root.querySelector('.detail-head');
    const note = h('div', {class: 'note warn', role: 'status'}, h('strong', {text: 'Outside your service area. '}), h('span', {text: (r.location || props[0]?.address || '') + ' isn’t in your list of towns. '}), h('a', {href: '#/settings/company', text: 'Edit service area'}));
    note.style.marginBottom = '16px';
    if (head) head.after(note); else root.prepend(note);
  }
};
