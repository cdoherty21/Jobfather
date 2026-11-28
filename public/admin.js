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
    ['Your business', [['Company profile, logo & document terms', '#/settings/company'], ['Branding (logo & color)', '#/settings/company'], ['Industry & features', '#/settings/features', owner], ['Quote & invoice numbering', '#/settings/company', owner], ['Services & service area', '#/settings/company'], ['Client hub (customer portal)', '#/settings/company'], ['Business hours', '#/settings/phone?s=calls', owner]]],
    ['Team', [['People, roles & access levels', '#/settings/team', owner], ['Hourly labor rates', '#/settings/team', owner], ['Timesheets', '#/time']]],
    ['Work & pricing', [['Products & services (price list)', '#/catalog'], ['Custom fields', '#/settings/fields'], ['Job checklists', '#/settings/forms'], ['Junk removal rates, trucks & item weights', '#/settings/junk']]],
    ['Communication', [['Text & email templates', '#/comms?view=templates'], ['Texting rules & consent', '#/settings/phone?s=texting', owner], ['Calls & voicemail', '#/settings/phone?s=calls', owner], ['Marketing & reviews', '#/marketing'], ['My notifications', '#/settings/account']]],
    ['Automation', [['Automations', '#/automations'], ['Tasks', '#/tasks']]],
    ['Connected apps', [['Stripe, QuickBooks, Google, website form', '#/settings/integrations']]],
    ['Security & data', [['Password & two-step sign-in', '#/settings/account'], ['Activity log (audit)', '#/settings/activity', owner], ['Download a backup', '#/settings/activity', owner], ['Usage, costs & health', '#/settings/usage'], ['Data retention & error log', '#/settings/usage', owner], ['Phone data retention', '#/settings/phone?s=retention', owner]]],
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

/* ---------- Usage & health ---------- */
const mb = b => b == null ? '—' : b < 1024 * 1024 ? Math.round(b / 1024) + ' KB' : (Math.round(b / 1024 / 1024 * 10) / 10) + ' MB';
const ago = iso => { if (!iso) return 'never'; const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' days ago'; };
const bar = (pct) => { const b = h('div', {class: 'meter'}, h('span')); b.firstChild.style.width = Math.min(100, pct || 0) + '%'; if (pct > 90) b.classList.add('high'); else if (pct > 70) b.classList.add('medium'); return b; };
SETTINGS.usage = async root => {
  const u = await api('ops/usage');
  const money = c => '$' + (c / 100).toFixed(2);
  if (u.warnings.length) root.append(h('div', {class: 'stack', style: 'margin-bottom:18px'}, ...u.warnings.map(w => h('div', {class: 'note ' + (w.level === 'high' ? 'error' : 'warn'), text: w.text}))));
  else root.append(h('div', {class: 'note ok', style: 'margin-bottom:18px', text: 'Everything is within the free limits and background tasks are running.'}));
  const db = u.database;
  const grid = h('div', {class: 'settings-index'});
  grid.append(card('Database', h('div', {class: 'card-body stack'},
    h('div', null, h('strong', {text: mb(db.bytes)}), h('span', {class: 'muted', text: ' of 500 MB free' + (db.pct != null ? ' · ' + db.pct + '%' : '')})), bar(db.pct),
    h('dl', {class: 'kv-compact'}, ...db.counts.flatMap(c => [h('dt', {text: c.label}), h('dd', {text: Number(c.rows ?? 0).toLocaleString()})])))));
  const f = u.files;
  grid.append(card('Files', h('div', {class: 'card-body'}, window.JF.props([['Job photos (in database)', mb(f.photos)], ...(f.photosR2 ? [['Job photos (R2)', mb(f.photosR2)]] : []), ['Dump-ticket photos', mb(f.tickets)], ['Product images', mb(f.catalog)], ['Phone greetings & picture texts', mb(f.phoneMedia)]]))));
  grid.append(card('Money spent on services this month', h('div', {class: 'card-body'}, window.JF.props([
    ['Twilio (phone & texts)', u.twilio ? '≈ $' + u.twilio.estimateDollars.toFixed(2) + ' estimated' : 'Not connected'],
    ['Stripe card fees', u.stripe.payments ? '≈ ' + money(u.stripe.estimatedFeesCents) + ' on ' + u.stripe.payments + ' payment' + (u.stripe.payments === 1 ? '' : 's') : '$0 — no card payments yet'],
    ['Email (Gmail)', u.email.month + ' sent this month · ' + u.email.today + ' today (free, about 500 a day)'],
    ['AI receptionist', u.ai?.enabled ? 'On (' + u.ai.provider + ') — billed by the provider' : 'Off — no cost'],
    ['Cloudflare', 'Free plan — $0']]))));
  const cron = u.cron;
  const tasks = Object.entries(cron?.tasks || {});
  grid.append(card('Background tasks', h('div', {class: 'card-body stack'},
    h('p', {class: 'muted', text: 'Run every 10 minutes: syncing, reminders, automations, campaigns. Last run ' + ago(cron?.lastRunAt) + (cron?.runsToday ? ' · ' + cron.runsToday + ' runs today' : '') + '.'}),
    tasks.length ? h('ul', {class: 'list-plain compact'}, ...tasks.map(([n, t]) => h('li', null, h('span', {class: 'badge ' + (t.ok ? 'b-green' : 'b-red'), text: t.ok ? 'OK' : 'Failed'}), h('span', {text: ' ' + n + ' · ' + ago(t.at) + (t.ok ? '' : ' — ' + t.lastError)})))) : h('p', {class: 'cell-sub', text: 'No runs recorded yet.'}),
    cron?.cleanup ? h('p', {class: 'cell-sub', text: 'Daily clean-up ran ' + ago(cron.cleanup.at) + '.'}) : '')));
  root.append(grid);
  root.append(h('p', {class: 'cell-sub', style: 'margin:14px 2px', text: u.notMeasured.join(' ')}));
  if (!isOwner()) return;
  // Retention
  const r = await api('ops/retention');
  const days = (k, v) => { const i = h('input', {type: 'number', min: '0', step: '1', value: v}); i.dataset.k = k; return i; };
  const inputs = [days('auditDays', r.auditDays), days('notificationsDays', r.notificationsDays), days('automationHistoryDays', r.automationHistoryDays), days('emailLogDays', r.emailLogDays), days('errorDays', r.errorDays)];
  root.append(card('Data retention', h('div', {class: 'card-body stack'},
    h('p', {class: 'muted', text: 'Old log data is cleaned up once a day to keep the database small. Clients, jobs, quotes, invoices, payments and expenses are never deleted. 0 means keep forever. Call and text history has its own settings under Phone → Data retention.'}),
    h('div', {class: 'row2'}, field('Activity log (days)', inputs[0]), field('Notifications (days)', inputs[1])),
    h('div', {class: 'row2'}, field('Automation history (days)', inputs[2]), field('Email text in client history (days)', inputs[3], 'The record that an email was sent is kept; only the message text is removed.')),
    field('Error log (days)', inputs[4]),
    h('div', null, btn('Save retention', () => act(async () => { await api('ops/retention', 'POST', Object.fromEntries(inputs.map(i => [i.dataset.k, Number(i.value)]))); toast('Retention saved'); }), 'primary')))));
  // Errors
  const errs = await api('ops/errors');
  const ec = card('Error log', h('div', {class: 'card-body'}, errs.length ? h('ul', {class: 'list-plain compact'}, ...errs.map(e => h('li', null, h('div', {class: 'cell-main', text: e.source + ' · ' + window.JF.fmtDateTime(e.created_at)}), h('div', {class: 'cell-sub mono', text: e.message.split('\n')[0]})))) : h('p', {class: 'cell-sub', text: 'No unexpected errors recorded.'})),
    ...(errs.length ? [btn('Clear', () => act(async () => { await api('ops/errors/clear', 'POST', {}); toast('Cleared'); route(); }), 'sm')] : []));
  ec.style.marginTop = '18px'; root.append(ec);
};

/* ---------- Features (module access & industry) ---------- */
SETTINGS.features = async root => {
  if (!isOwner()) { root.append(card('Features', h('p', {class: 'card-body muted', text: 'Only an owner can change features.'}))); return; }
  const f = await api('features');
  const ind = h('select', null, h('option', {value: '', text: 'Choose your industry'}), ...f.industries.map(i => h('option', {value: i.key, text: i.label})));
  ind.value = f.industry || '';
  const apply = h('input', {type: 'checkbox'});
  root.append(card('Your industry', h('div', {class: 'card-body stack'},
    h('p', {class: 'muted', text: 'Sets sensible defaults for your trade. Your existing clients, jobs and settings are kept.'}),
    field('Industry', ind), h('label', {class: 'check-inline'}, apply, h('span', {text: 'Also update the service name and turn the trade-specific tools on or off to match'})),
    h('div', null, btn('Save industry', () => act(async () => { if (!ind.value) throw new Error('Choose an industry'); await api('features', 'POST', {industry: ind.value, applyPreset: apply.checked}); toast('Industry saved'); route(); }), 'primary')))));
  const list = h('div', {class: 'stack'});
  for (const m of f.modules) {
    const i = h('input', {type: 'checkbox', checked: m.on});
    i.onchange = () => act(async () => { await api('features', 'POST', {modules: {[m.key]: i.checked}}); toast(m.label + (i.checked ? ' turned on' : ' turned off') + ' — reloading'); setTimeout(() => location.reload(), 700); });
    list.append(h('label', {class: 'feature-row'}, i, h('span', null, h('strong', {text: m.label}), h('span', {class: 'cell-sub', text: m.hint}))));
  }
  const c = card('Features', h('div', {class: 'card-body stack'}, h('p', {class: 'muted', text: 'Turn off what your business doesn’t use to keep Jobfather simple. Turning something off hides it for everyone and blocks it on the server; nothing is deleted, and turning it back on brings everything back.'}), list));
  c.style.marginTop = '18px'; root.append(c);
  const p = card('Plan', h('div', {class: 'card-body'}, window.JF.props([['Plan', f.plan.name], ['Billing', 'Not active — Jobfather doesn’t charge for anything']])));
  p.style.marginTop = '18px'; root.append(p);
};

/* ---------- Company: branding ---------- */
const withNumbering = SETTINGS.company;
SETTINGS.company = async root => {
  await withNumbering(root);
  const co = await getCompany();
  const owner = isOwner();
  const preview = h('img', {src: co.logoVersion ? '/brand/logo?v=' + encodeURIComponent(co.logoVersion) : '/gg-logo.png', alt: 'Current logo', class: 'brand-preview'});
  const color = h('input', {type: 'color', value: /^#[0-9a-f]{6}$/i.test(co.brandColor || '') ? co.brandColor : '#c9a24a', disabled: !owner});
  const upload = () => {
    const input = h('input', {type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true});
    input.onchange = () => act(async () => {
      const file = input.files[0]; input.remove(); if (!file) return;
      const bmp = await createImageBitmap(file).catch(() => null); if (!bmp) throw new Error('That file isn’t an image');
      const s = Math.min(1, 512 / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas'); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      const blob = await new Promise(r => c.toBlob(r, 'image/png'));
      const data = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.onerror = rej; fr.readAsDataURL(blob); });
      await api('brand/logo', 'POST', {data}); company = null; toast('Logo updated'); route();
    });
    document.body.append(input); input.click();
  };
  const b = card('Branding', h('div', {class: 'card-body stack'},
    h('p', {class: 'muted', text: 'What clients see on their client hub, quotes, invoices, emails and payment pages. Jobfather’s own name is never shown to clients.'}),
    h('div', {class: 'brand-row'}, preview, h('div', {class: 'stack'},
      owner ? h('div', {class: 'actions'}, btn('Upload logo', upload, 'sm'), co.logoVersion ? btn('Use the original logo', () => act(async () => { await api('brand/logo', 'POST', {remove: true}); company = null; toast('Original logo restored'); route(); }), 'sm') : '') : '',
      h('span', {class: 'cell-sub', text: 'PNG or JPEG, square works best. It’s resized to 512 px.'}))),
    field('Brand color', color, 'Used for the header line on the client hub and the table headings on quotes and invoices.'),
    owner ? h('div', {class: 'actions'}, btn('Save color', () => act(async () => { company = await api('company', 'POST', {brandColor: color.value}); toast('Brand color saved'); }), 'primary'), co.brandColor ? btn('Use default colors', () => act(async () => { company = await api('company', 'POST', {brandColor: ''}); toast('Default colors restored'); route(); }), 'sm') : '') : h('p', {class: 'cell-sub', text: 'Only an owner can change branding.'})));
  b.style.marginBottom = '18px'; const tabs = root.querySelector('.tabs'); tabs ? tabs.after(b) : root.append(b);
};
