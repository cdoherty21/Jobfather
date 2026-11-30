// Jobfather web client. Plain ES modules, no build step. All DOM text is set via textContent.
const $ = s => document.querySelector(s);
const view = $('#view');

/* ---------- DOM helpers ---------- */
function h(tag, attrs, ...kids) {
  const node = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k in node && k !== 'list') node[k] = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) node.append(kid instanceof Node ? kid : String(kid));
  return node;
}
const ICONS = {
  briefcase: 'M4 8h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1zM9 8V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3M3 13h18',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  home: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  calendar: 'M7 3v3M17 3v3M4 8h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z',
  users: 'M16 19v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM22 19v-1a4 4 0 0 0-3-3.87M16 4.13a3 3 0 0 1 0 5.74',
  inbox: 'M22 12h-6l-2 3h-4l-2-3H2M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z',
  quote: 'M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8zM14 3v5h5M9 13h6M9 17h6',
  truck: 'M3 6h11v10H3zM14 9h4l3 3v4h-7M7.5 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM17.5 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z',
  invoice: 'M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2zM9 8h6M9 12h6M9 16h4',
  card: 'M3 6h18v12H3zM3 10h18M7 15h3',
  expense: 'M4 7h16v12H4zM4 7l2-3h12l2 3M16 13h2',
  calc: 'M6 3h12a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM8 7h8M8 12h.01M12 12h.01M16 12h.01M8 16h.01M12 16h.01M16 16h.01',
  plug: 'M9 2v6M15 2v6M6 8h12v3a6 6 0 0 1-12 0zM12 17v5',
  plus: 'M12 5v14M5 12h14',
  menu: 'M4 6h16M4 12h16M4 18h16',
  x: 'M6 6l12 12M18 6 6 18',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  left: 'M15 18l-6-6 6-6', right: 'M9 18l6-6-6-6', back: 'M19 12H5M12 19l-7-7 7-7',
  phone: 'M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z',
  mail: 'M4 5h16v14H4zM4 6l8 7 8-7',
  pin: 'M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11zM12 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  edit: 'M4 20h4L19 9l-4-4L4 16zM14 6l4 4',
  check: 'M5 12l5 5L20 7',
  chevron: 'M6 9l6 6 6-6',
  megaphone: 'M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1zM15 9a3 3 0 0 1 0 6M18 6a7 7 0 0 1 0 12',
  chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  tag: 'M3 3h8l10 10-8 8L3 11zM7.5 7.5h.01',
  bolt: 'M13 2 4 14h7l-1 8 9-12h-7z',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0',
  send: 'M22 2 11 13M22 2l-7 20-4-9-9-4z',
  link: 'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7',
  upload: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12',
};
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('class', 'i'); svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', ICONS[name]); svg.append(p);
  return svg;
}

/* ---------- Formatting ---------- */
const money = c => new Intl.NumberFormat('en-US', {style: 'currency', currency: 'USD'}).format((c || 0) / 100);
const moneyShort = c => new Intl.NumberFormat('en-US', {style: 'currency', currency: 'USD', maximumFractionDigits: 0}).format((c || 0) / 100);
const parseDate = v => v ? new Date(/Z$|[+-]\d\d:?\d\d$/.test(v) ? v : v.replace(' ', 'T') + 'Z') : null;
const fmtDate = v => v ? parseDate(v).toLocaleDateString(undefined, {month: 'short', day: 'numeric', year: 'numeric'}) : '—';
const fmtTime = v => parseDate(v).toLocaleTimeString(undefined, {hour: 'numeric', minute: '2-digit'});
const fmtDateTime = v => v ? parseDate(v).toLocaleString(undefined, {weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'}) : 'Unscheduled';
/* Job dates. All-day jobs store UTC midnights (end exclusive, like Google Calendar), so their dates are read in UTC. */
const pad2 = n => String(n).padStart(2, '0');
const localYmd = d => d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
const hm = d => pad2(d.getHours()) + ':' + pad2(d.getMinutes());
const utcYmd = iso => new Date(iso).toISOString().slice(0, 10);
const fmtDay = ymd => new Date(ymd + 'T12:00:00').toLocaleDateString(undefined, {weekday: 'short', month: 'short', day: 'numeric'});
const jobFirstDay = j => j.all_day ? utcYmd(j.scheduled_start) : localYmd(parseDate(j.scheduled_start));
const jobLastDay = j => j.all_day ? (j.scheduled_end ? utcYmd(Date.parse(j.scheduled_end) - 86400000) : utcYmd(j.scheduled_start)) : (j.scheduled_end ? localYmd(new Date(parseDate(j.scheduled_end) - 1)) : jobFirstDay(j));
const jobCovers = (j, ymd) => !!j.scheduled_start && ymd >= jobFirstDay(j) && ymd <= jobLastDay(j);
function jobWhen(j) {
  if (!j.scheduled_start) return 'Unscheduled';
  const a = jobFirstDay(j), b = jobLastDay(j);
  if (j.all_day) return (a === b ? fmtDay(a) : fmtDay(a) + ' – ' + fmtDay(b)) + ' · All day';
  if (!j.scheduled_end) return fmtDateTime(j.scheduled_start);
  return fmtDateTime(j.scheduled_start) + ' – ' + (a === b ? fmtTime(j.scheduled_end) : fmtDateTime(j.scheduled_end));
}
const shortId = id => String(id).replace(/^([a-z-]+:)+/, '').slice(0, 6).toUpperCase();
const docNo = r => r && r.number != null ? String(r.number) : shortId(r?.id);
const PALETTE = ['#2e90fa', '#7a5af8', '#17b26a', '#f79009', '#ee46bc', '#15b79e', '#b9862f', '#6172f3'];
function initials(name, large) {
  const parts = String(name || '?').trim().split(/\s+/);
  const txt = (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
  let hash = 0; for (const ch of String(name)) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const node = h('span', {class: 'initials' + (large ? ' lg' : ''), text: txt});
  node.style.background = PALETTE[hash % PALETTE.length];
  return node;
}

/* ---------- Status vocab ---------- */
const STATUS = {
  requests: {new: ['New', 'blue'], reviewing: ['Assessment', 'amber'], quoted: ['Converted', 'green'], closed: ['Archived', 'gray']},
  quotes: {draft: ['Draft', 'gray'], sent: ['Awaiting response', 'amber'], approved: ['Approved', 'green'], declined: ['Declined', 'red'], expired: ['Expired', 'gray']},
  jobs: {unscheduled: ['Unscheduled', 'amber'], scheduled: ['Scheduled', 'blue'], in_progress: ['In progress', 'purple'], completed: ['Completed', 'green'], cancelled: ['Cancelled', 'gray']},
  invoices: {draft: ['Draft', 'gray'], sent: ['Awaiting payment', 'amber'], partial: ['Partially paid', 'blue'], paid: ['Paid', 'green'], void: ['Void', 'gray']},
};
const badge = (type, s) => { const [label, color] = STATUS[type]?.[s] || [s, 'gray']; return h('span', {class: 'badge b-' + color, text: label}); };

/* ---------- API ---------- */
async function api(path, method = 'GET', body) {
  let r;
  try { r = await fetch('/api/' + path, {method, headers: body ? {'Content-Type': 'application/json'} : {}, body: body ? JSON.stringify(body) : undefined}); }
  catch { throw Object.assign(new Error('No connection. Check your signal and try again.'), {offline: true}); }
  let data; try { data = await r.json(); } catch { data = {}; }
  if (r.status === 401 && data.signedOut) { location.replace('/login'); throw new Error('Signed out'); }
  if (!r.ok) throw new Error(data.error || 'Request failed (' + r.status + ')');
  return data;
}
const qs = o => Object.entries(o).filter(([, v]) => v != null && v !== '').map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&');
const enc = encodeURIComponent;

/* ---------- Toasts ---------- */
function toast(msg, error, action) {
  const t = h('div', {class: 'toast' + (error ? ' error' : ''), role: error ? 'alert' : 'status'}, error ? null : icon('check'), h('span', {text: msg}), action ? h('button', {class: 'toast-action', type: 'button', text: action.label, onclick: () => { t.remove(); action.run(); }}) : null);
  $('#toasts').append(t); if (!action) setTimeout(() => t.remove(), error ? 6000 : 3200);
}

/* ---------- Drawer forms ---------- */
const FIELDS = {
  customers: [{k: 'name', label: 'Client name', req: true, ph: 'e.g. Acme Storage or Jane Smith'}, {row: [{k: 'phone', label: 'Phone', type: 'tel'}, {k: 'email', label: 'Email', type: 'email'}]}, {k: 'addresses', type: 'addresses', createOnly: true}, {k: 'billing', type: 'billing', editOnly: true}, {k: 'job_notes', label: 'Job notes', type: 'textarea', createOnly: true, ph: 'What needs to go? Items, volume, stairs/access, preferred dates…', hint: 'Saved as a new request for this client so it’s ready to quote.'}, {row: [{k: 'tax_exempt', label: 'Tax-exempt client', type: 'bool', when: () => ME?.taxOn}, {k: 'tax_exempt_id', label: 'Exemption certificate #', when: () => ME?.taxOn}]}],
  properties: [{k: 'customer_id', label: 'Client', type: 'client', req: true}, {k: 'site', type: 'site'}],
  requests: [{k: 'customer_id', label: 'Client', type: 'client', req: true}, {k: 'description', label: 'What does the client need?', type: 'textarea', req: true, ph: 'Items, volume, access notes, preferred dates…'}, {k: 'status', label: 'Status', type: 'status', editOnly: true}],
  quotes: [{k: 'customer_id', label: 'Client', type: 'client', req: true}, {k: 'property_id', label: 'Service location', type: 'property'}, {k: 'total_cents', label: 'Quote total', type: 'money', req: true, hint: 'Add line items on the quote to calculate this automatically.'}, {k: 'estimated_cost_cents', label: 'Estimated cost', type: 'money', hint: 'Internal only — used for margin tracking.'}, {k: 'deposit_cents', label: 'Deposit required on approval', type: 'money', hint: 'Optional. With Stripe connected, the client pays it online when they approve.'}, {k: 'message', label: 'Message to the client', type: 'textarea', ph: 'Shown at the top of the quote in their client hub.'}, {k: 'status', label: 'Status', type: 'status', editOnly: true}, {k: 'deposit_pct_bps', label: 'Or deposit as % of total', type: 'pct', hint: 'If set, the deposit follows the total (e.g. 25). Leave empty to use the amount above.'}],
  jobs: [{k: 'customer_id', label: 'Client', type: 'client', req: true}, {k: 'property_id', label: 'Service location', type: 'property', req: true}, {k: 'instructions', label: 'Job Description', type: 'textarea', req: true, ph: 'What needs to be done: items, access, gate code, parking, who to call on arrival…', hint: 'Your crew sees this on their phone.'}, {k: 'price_cents', label: 'Price', type: 'money', req: true, when: v => !v.quote_id, hint: 'What you’ll charge, before tax. The job’s invoice uses this price. (Jobs made from a quote use the quote’s total.)'}, {k: 'schedule', label: 'When', type: 'schedule', req: true}, {k: 'status', label: 'Status', type: 'status', req: true, editOnly: true}],
  invoices: [{k: 'job_id', label: 'Job', type: 'job', req: true}, {k: 'total_cents', label: 'Invoice total', type: 'money', req: true}, {k: 'status', label: 'Status', type: 'status', editOnly: true}],
  job_income: [{k: 'job_id', label: 'Job', type: 'job', req: true}, {k: 'amount_cents', label: 'Amount received', type: 'money', req: true}, {k: 'note', label: 'Note', ph: 'e.g. Copper and steel at the scrap yard, 340 lb'}],
  expenses: [{k: 'job_id', label: 'Job', type: 'job', req: true}, {k: 'category', label: 'Category', type: 'category', req: true}, {row: [{k: 'amount_cents', label: 'Amount', type: 'money', req: true}, {k: 'weight_lb', label: 'Weight (lb)', type: 'number', hint: 'For dump tickets'}]}],
};
const NOUN = {job_income: 'scrap income', customers: 'client', properties: 'property', requests: 'request', quotes: 'quote', jobs: 'job', invoices: 'invoice', expenses: 'expense'};
const EDITABLE_STATUS = {requests: ['new', 'reviewing', 'quoted', 'closed'], quotes: ['draft', 'sent', 'approved', 'declined', 'expired'], jobs: ['unscheduled', 'scheduled', 'in_progress', 'completed', 'cancelled'], invoices: ['draft', 'sent', 'void']};
const LINKED = ['customer_id', 'property_id', 'job_id', 'quote_id'];

function openDrawer(title, build, submitLabel = 'Save') {
  closeDrawer();
  const root = $('#drawer-root'), prev = document.activeElement;
  const scrim = h('div', {class: 'drawer-scrim', onclick: () => closeDrawer()});
  const err = h('div', {class: 'form-error', hidden: true});
  const body = h('div', {class: 'drawer-body'}, err);
  const submit = h('button', {class: 'btn primary', type: 'submit', text: submitLabel});
  const form = h('form', {novalidate: false}, body, h('div', {class: 'drawer-foot'}, h('button', {class: 'btn', type: 'button', text: 'Cancel', onclick: () => closeDrawer()}), submit));
  const panel = h('div', {class: 'drawer', role: 'dialog', 'aria-modal': 'true', 'aria-label': title},
    h('div', {class: 'drawer-head'}, h('h2', {text: title}), h('button', {class: 'icon-btn', type: 'button', 'aria-label': 'Close', onclick: () => closeDrawer()}, icon('x'))), form);
  root.replaceChildren(scrim, panel);
  closeDrawer.restore = prev;
  const onKey = e => { if (e.key === 'Escape') closeDrawer(); };
  document.addEventListener('keydown', onKey); closeDrawer.off = () => document.removeEventListener('keydown', onKey);
  Promise.resolve(build(body)).then(onSubmit => {
    // Information-only drawers (no save step) show just a Close button.
    if (!onSubmit) { submit.hidden = true; form.querySelector('.drawer-foot .btn:not(.primary)').textContent = 'Close'; form.addEventListener('submit', e => e.preventDefault()); return; }
    form.addEventListener('submit', async e => {
      e.preventDefault(); err.hidden = true; submit.disabled = true;
      try { await onSubmit(); closeDrawer(); } catch (x) { err.textContent = x.message; err.hidden = false; } finally { submit.disabled = false; }
    });
    body.querySelector('input:not([disabled]),select:not([disabled]),textarea')?.focus();
  }).catch(x => { err.textContent = x.message; err.hidden = false; });
}
function closeDrawer() { $('#drawer-root').replaceChildren(); closeDrawer.off?.(); closeDrawer.off = null; closeDrawer.restore?.focus?.(); closeDrawer.restore = null; }

let fieldSeq = 0;
function field(label, control, hint) {
  const id = 'f' + (++fieldSeq); control.id = id;
  const wrap = h('div', {class: 'field'}, h('label', {for: id, text: label}), control.closest?.('.money-input, .ac') ? control.parentNode : control);
  if (hint) wrap.append(h('div', {class: 'hint', text: hint}));
  return wrap;
}
async function options(path, labelFn) { const rows = await api(path); return rows.map(r => [r.id, labelFn(r)]); }
function select(opts, value, placeholder = 'Select…') {
  const s = h('select', null, h('option', {value: '', text: placeholder}));
  for (const [v, label] of opts) s.append(h('option', {value: v, text: label}));
  if (value != null) s.value = value;
  return s;
}

// Generic create/edit drawer for a table. prefill sets values on create.
function recordForm(table, record, prefill = {}, after) {
  const editing = !!record, noun = NOUN[table];
  openDrawer((editing ? 'Edit ' : 'New ') + noun, async body => {
    const controls = {}, special = {}, values = {...prefill, ...(record || {})};
    let propertySel = null, schedule = null, newClient = null, created = null, visits = null;
    const loadProperties = async customerId => {
      if (!propertySel) return;
      propertySel.disabled = customerId === NEW_CLIENT;
      if (customerId === NEW_CLIENT) { propertySel.replaceChildren(h('option', {value: '', text: 'Uses the new client’s address (if entered)'})); return; }
      const opts = customerId ? await options('properties?' + qs({customer_id: customerId, limit: 100}), p => p.address) : [];
      propertySel.replaceChildren(h('option', {value: '', text: customerId ? (opts.length ? 'No service location' : 'No sites saved for this client') : 'Choose a client first'}));
      for (const [v, l] of opts) propertySel.append(h('option', {value: v, text: l}));
      if (values.property_id) propertySel.value = values.property_id;
      else if (opts.length === 1 && !editing) propertySel.value = opts[0][0];// one site: use it
    };
    const build = async f => {
      if (f.when && !f.when(values)) return null;
      if (f.editOnly && !editing) return null;
      if (f.createOnly && editing) return null;
      let c;
      const v = values[f.k];
      if (f.type === 'client') {
        // Type-to-search client box. When creating, a client that isn't on file can be added on the spot.
        const allowNew = !editing && table !== 'properties';
        const picker = clientPicker({allowNew});
        if (v) await picker.setValue(v);
        if (editing && LINKED.includes(f.k)) picker.disable();
        c = picker.hidden;
        if (allowNew) { newClient = newClientFields(table !== 'requests', async m => { await picker.setValue(m.id); c.dispatchEvent(new Event('change')); toast('Using ' + m.name); }); c.addEventListener('change', () => newClient.show(c.value === NEW_CLIENT, picker.typed())); }
        controls[f.k] = {c, f};
        return h('div', null, field(f.label + (f.req ? '' : ' (optional)'), picker.input, allowNew && !v ? 'Start typing a name, phone or email. Not on file yet? Choose “Add new client”.' : null), newClient ? newClient.node : null);
      }
      else if (f.type === 'addresses') { const a = addressPair(); special[f.k] = {f, a}; return a.node; }
      else if (f.type === 'billing') { const a = addressParts(billingParts(record), 'Billing Address'); special[f.k] = {f, a}; return a.node; }
      else if (f.type === 'site') { const a = addressParts(record ? (record.street ? record : splitAddress(record.address)) : {}, 'Site Address'); special[f.k] = {f, a}; return a.node; }
      else if (f.type === 'schedule') {
        schedule = scheduleInput(values, {required: !!f.req});
        // Jobs: more dates and times (visit 2, 3…) under the first one.
        if (table === 'jobs') visits = await visitsEditor(editing ? await api('jobs/' + enc(record.id) + '/visits').catch(() => []) : []);
        return h('div', {class: 'field'}, h('label', {text: f.label}), schedule.node, f.hint ? h('div', {class: 'hint', text: f.hint}) : null, visits ? visits.node : null);
      }
      else if (f.type === 'property') { c = propertySel = h('select'); }
      else if (f.type === 'job') {
        const label = r => jobLabel(r) + (r.scheduled_start ? ' · ' + fmtDate(r.scheduled_start) : '');
        // Opened from a job's page (Add cost, Add scrap income…): that job is already chosen, so show it instead of a list.
        if (v && !editing && prefill[f.k]) {
          const j = await api('jobs/' + enc(v)).catch(() => null);
          c = select([[v, j ? label(j) : 'This job']], v); c.hidden = true;
          controls[f.k] = {c, f};
          return h('div', {class: 'field'}, h('label', {text: f.label}), h('div', {class: 'static-value', text: j ? label(j) : 'This job'}), c);
        }
        // Otherwise pick from the most recent jobs (the one being edited is always included).
        // Only jobs dated today or earlier (no future jobs) — costs and invoices are for work that's happened.
        const now = new Date(), tonight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
        const rows = await api('jobs?' + qs({limit: 100, sort: 'newest', scheduled_start_to: tonight.toISOString()}));
        if (v && !rows.some(r => r.id === v)) { const j = await api('jobs/' + enc(v)).catch(() => null); if (j) rows.unshift(j); }
        c = select(rows.map(r => [r.id, label(r)]), v, 'Select a job');
      }
      else if (f.type === 'status') c = select(EDITABLE_STATUS[table].map(s => [s, STATUS[table][s][0]]), v, 'Select status');
      else if (f.type === 'category') { c = h('input', {list: 'cat-list', value: v || ''}); body.append(h('datalist', {id: 'cat-list'}, ...['Labor', 'Dump / disposal fees', 'Fuel & mileage', 'Equipment rental', 'Supplies', 'Subcontractor', 'Other'].map(x => h('option', {value: x})))); }
      else if (f.type === 'address') c = addressInput(v || '');
      else if (f.type === 'textarea') c = h('textarea', {value: v || '', placeholder: f.ph || ''});
      else if (f.type === 'money') { c = h('input', {type: 'number', min: '0', step: '0.01', inputMode: 'decimal', value: v != null ? (v / 100).toFixed(2) : ''}); h('div', {class: 'money-input'}, c); }
      else if (f.type === 'number') c = h('input', {type: 'number', min: '0', step: 'any', value: v ?? ''});
      else if (f.type === 'pct') c = h('input', {type: 'number', min: '0', max: '100', step: '0.5', inputMode: 'decimal', value: v ? v / 100 : ''});
      else if (f.type === 'bool') { c = h('input', {type: 'checkbox', checked: !!v}); controls[f.k] = {c, f}; return h('label', {class: 'field check'}, c, h('span', {text: f.label})); }
      else if (f.type === 'datetime') { c = h('input', {type: 'datetime-local'}); if (v) { const d = parseDate(v); c.value = new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); } }
      else c = h('input', {type: f.type || 'text', value: v || '', placeholder: f.ph || '', maxLength: 4000});
      if (f.req) c.required = true;
      if (editing && LINKED.includes(f.k)) c.disabled = true;
      controls[f.k] = {c, f};
      return field(f.label + (f.req ? '' : ' (optional)'), c, f.hint);
    };
    for (const f of FIELDS[table]) {
      if (f.row) { const parts = (await Promise.all(f.row.map(build))).filter(Boolean); body.append(h('div', {class: 'row2'}, parts)); }
      else { const node = await build(f); if (node) body.append(node); }
    }
    const dup = table === 'customers' ? duplicateWatch(controls.phone?.c, controls.email?.c, {excludeId: record?.id}) : null;
    if (dup) controls.email?.c.closest('.row2')?.after(dup.node);
    if (controls.customer_id && propertySel) {
      await loadProperties(values.customer_id);
      controls.customer_id.c.addEventListener('change', () => { values.property_id = null; loadProperties(controls.customer_id.c.value); });
    }
    return async () => {
      const out = {};
      const sched = schedule ? schedule.collect() : null;
      for (const [k, {c, f}] of Object.entries(controls)) {
        if (c.disabled) continue;
        if (f.type === 'bool') { if (c.checked !== !!record?.[k] || !editing) out[k] = c.checked; continue; }
        if (f.type === 'pct') { out[k] = c.value.trim() === '' ? 0 : Math.round(Number(c.value) * 100); continue; }
        const raw = c.value.trim();
        if (!raw && f.type === 'client' && f.req && !editing) throw new Error('Choose a client — start typing their name, or add a new client');
        if (!raw) { if (editing && f.type !== 'status' && f.type !== 'money' && record[k] != null) out[k] = null; continue; }
        out[k] = f.type === 'money' ? Math.round(Number(raw) * 100) : f.type === 'number' ? Number(raw) : f.type === 'datetime' ? new Date(raw).toISOString() : raw;
      }
      // Addresses: billing goes on the client; a site address is a property (edited separately from billing).
      const nul = p => p && Object.fromEntries(PARTS.map(k => [k, p[k] || null]));
      for (const {f, a} of Object.values(special)) {
        const v = nul(a.collect());
        if (f.type === 'addresses') out.addresses = v ? a.collect() : null;
        else if (f.type === 'billing') { const b = toBilling(v); if (PARTS.some(k => (b['billing_' + k] || null) !== (record?.['billing_' + k] || null))) Object.assign(out, b); }
        else if (f.type === 'site') { if (!v) throw new Error('Enter the site address'); Object.assign(out, v); }
      }
      if (table === 'jobs') {
        if (sched && !sched.scheduled_start && FIELDS.jobs.find(f => f.k === 'schedule').req) throw new Error('Choose the date and time');
        if (controls.instructions && !controls.instructions.c.value.trim()) throw new Error('Enter the job description');
        if (controls.price_cents && !controls.price_cents.c.disabled && controls.price_cents.c.value.trim() === '') throw new Error('Enter the price');
        if (controls.property_id && !controls.property_id.c.disabled && !controls.property_id.c.value) throw new Error('Choose the service location');
      }
      const extra = visits ? visits.collect() : null;
      if (sched) {
        if (sched.scheduled_start) Object.assign(out, sched);
        else if (editing && record.scheduled_start) { Object.assign(out, {scheduled_start: null, scheduled_end: null}); if ((out.status || record.status) === 'scheduled') out.status = 'unscheduled'; }
      }
      if (table === 'jobs' && out.scheduled_start && (editing ? (out.status || record.status) === 'unscheduled' : !out.status)) out.status = 'scheduled';
      if (dup && (!editing || ['phone', 'email'].some(k => k in out))) await dup.guard();
      if (out.customer_id === NEW_CLIENT) {
        if (!created) await newClient.dup.guard();
        // Reuse the client if an earlier attempt created it but the record itself failed.
        if (!created) created = await createClient(newClient.collect());
        out.customer_id = created.id;
        if (propertySel && created.propertyId) out.property_id = created.propertyId;
      }
      let res, notes = false;
      if (table === 'customers' && !editing) { const r = await createClient(out); res = {id: r.id}; notes = r.notes; }
      else res = await api(table + (editing ? '/' + enc(record.id) : ''), editing ? 'PATCH' : 'POST', out);
      if (extra && (extra.length || editing)) await api('jobs/' + enc(res.id || record.id) + '/visits', 'POST', {visits: extra});
      toast((noun[0].toUpperCase() + noun.slice(1)) + (editing ? ' updated' : ' created') + (created ? ' for new client ' + created.name : '') + (notes ? ' with a new request' : ''));
      if (after) after(res.id || record?.id); else route();
    };
  }, editing ? 'Save changes' : 'Create ' + noun);
}

const NEW_CLIENT = '__new_client';
// Creates a client the same way as the Clients page: the address becomes a property, job notes become a request.
async function createClient(d) {
  const {address, addresses, job_notes, ...core} = d;
  const clean = p => p && Object.fromEntries(PARTS.map(k => [k, p[k] || null]));
  const billing = clean(addresses?.billing), site = clean(addresses?.site) || (address ? {address} : null);
  const res = await api('customers', 'POST', {...core, ...(billing ? toBilling(billing) : {})});
  const propertyId = site ? (await api('properties', 'POST', {customer_id: res.id, ...site})).id : null;
  if (job_notes) await api('requests', 'POST', {customer_id: res.id, description: job_notes});
  return {id: res.id, name: core.name, propertyId, notes: !!job_notes};
}
// Warns while a phone or email is typed when a client already has it, so nobody is added twice. The form can't be
// saved until the person picks the existing client or ticks "add anyway". onUse (pickers only) switches to that client.
function duplicateWatch(phone, email, {excludeId = null, onUse = null} = {}) {
  const ack = h('input', {type: 'checkbox'});
  const box = h('div', {class: 'note warn dup-note', hidden: true});
  let matches = [], seq = 0, timer = null;
  const check = async () => {
    const p = phone?.value.trim() || '', e = email?.value.trim() || '';
    const n = ++seq;
    matches = (p.replace(/\D/g, '').length >= 10 || /@/.test(e)) ? await api('customers/matches?' + qs({phone: p, email: e, exclude: excludeId})).catch(() => []) : [];
    if (n !== seq) return;
    ack.checked = false;
    if (!matches.length) { box.hidden = true; return; }
    box.replaceChildren(h('strong', {text: matches.length === 1 ? 'Already on file:' : 'These clients have the same contact details:'}),
      h('ul', {class: 'list-plain dup-list'}, ...matches.map(m => h('li', null,
        two(m.name + (m.lead ? ' (lead)' : ''), 'Same ' + m.match.join(' and ') + ' · ' + [m.phone, m.email].filter(Boolean).join(' · ')),
        h('div', {class: 'actions'}, onUse ? btn('Use this client', () => onUse(m), 'sm primary') : null, h('a', {class: 'btn sm', href: '#/clients/' + enc(m.id), target: '_blank', rel: 'noopener', text: 'Open'}))))),
      h('label', {class: 'field check'}, ack, h('span', {text: excludeId ? 'Save anyway — they really share this phone or email' : 'This is a different person — add a new client anyway'})));
    box.hidden = false;
  };
  const later = () => { clearTimeout(timer); timer = setTimeout(check, 400); };
  for (const el of [phone, email]) if (el) { el.addEventListener('input', later); el.addEventListener('blur', check); }
  return {
    node: box,
    // Call before saving: throws while a match is showing and "anyway" isn't ticked.
    async guard() { clearTimeout(timer); await check(); if (matches.length && !ack.checked) { box.scrollIntoView({block: 'center'}); throw new Error(matches[0].name + ' already has this ' + matches[0].match.join(' and ') + '. Use that client, or tick the box to add a new one anyway.'); } },
  };
}
// Inline "new client" section for pickers, built from the same fields as the client form.
function newClientFields(withNotes, onUse) {
  const inputs = {};
  let pair = null;
  const make = f => {
    if (f.when && !f.when({})) return '';
    if (f.editOnly) return '';
    if (f.type === 'addresses') { pair = addressPair(); return pair.node; }
    if (f.type === 'bool') { const c = h('input', {type: 'checkbox'}); inputs[f.k] = c; return h('label', {class: 'field check'}, c, h('span', {text: f.label})); }
    const c = f.type === 'address' ? addressInput('') : f.type === 'textarea' ? h('textarea', {placeholder: f.ph || ''}) : h('input', {type: f.type || 'text', placeholder: f.ph || '', maxLength: 4000});
    inputs[f.k] = c;
    return field(f.label + (f.req ? '' : ' (optional)'), c, f.hint);
  };
  const node = h('div', {class: 'subform', hidden: true}, h('div', {class: 'subform-title', text: 'New client'}));
  for (const f of FIELDS.customers) {
    if (f.k === 'job_notes' && !withNotes) continue;
    node.append(f.row ? h('div', {class: 'row2'}, ...f.row.map(make)) : make(f));
  }
  const dup = duplicateWatch(inputs.phone, inputs.email, {onUse});
  inputs.email?.closest('.row2')?.after(dup.node);
  return {
    node, dup,
    show(on, name) { node.hidden = !on; inputs.name.required = on; if (!on) return; if (name && !inputs.name.value) inputs.name.value = name; (inputs.name.value ? inputs.phone || inputs.name : inputs.name).focus(); },
    collect() { const out = {}; if (pair) out.addresses = pair.collect(); for (const [k, c] of Object.entries(inputs)) { if (c.type === 'checkbox') { if (c.checked) out[k] = true; continue; } const v = c.value.trim(); if (v) out[k] = v; } if (!out.name) throw new Error('Enter the new client’s name'); return out; },
  };
}

// Google Calendar–style picker: start/end date and time, or all day. Returns {node, collect}.
// More dates on a job: each extra visit has its own start/end (or all day). Visit 1 is the job's own date above.
async function visitsEditor(existing) {
  const rows = [];
  const list = h('div', {class: 'visits-list'});
  const add = v => {
    const sch = scheduleInput(v ? {scheduled_start: v.starts_at, scheduled_end: v.ends_at, all_day: v.all_day} : {}, {required: true});
    const row = {sch, node: null};
    row.node = h('div', {class: 'visit-row'}, h('div', {class: 'visit-head'}, h('strong', {class: 'visit-title'}), btn('Remove', () => { rows.splice(rows.indexOf(row), 1); row.node.remove(); number(); }, 'sm ghost danger')), sch.node);
    rows.push(row); list.append(row.node); number();
  };
  const number = () => rows.forEach((r, i) => { r.node.querySelector('.visit-title').textContent = 'Visit ' + (i + 2); });
  for (const v of existing) add(v);
  const more = btn('Add another date & time', () => add(null), 'sm', 'plus');
  return {
    node: h('div', {class: 'visits-editor'}, list, more),
    collect() { return rows.map((r, i) => { const c = r.sch.collect(); if (!c.scheduled_start) throw new Error('Visit ' + (i + 2) + ': choose a date, or remove it'); return {starts_at: c.scheduled_start, ends_at: c.scheduled_end, all_day: !!c.all_day}; }); },
  };
}
function scheduleInput(v, {required = false} = {}) {
  const allDay = h('input', {type: 'checkbox'});
  const sd = h('input', {type: 'date', 'aria-label': 'Start date'}), st = h('input', {type: 'time', step: 900, 'aria-label': 'Start time'});
  const ed = h('input', {type: 'date', 'aria-label': 'End date'}), et = h('input', {type: 'time', step: 900, 'aria-label': 'End time'});
  if (v.scheduled_start) {
    allDay.checked = !!v.all_day;
    if (v.all_day) { sd.value = utcYmd(v.scheduled_start); ed.value = jobLastDay(v); }
    else { const s = parseDate(v.scheduled_start), e = v.scheduled_end ? parseDate(v.scheduled_end) : new Date(s.getTime() + 7200000); sd.value = localYmd(s); st.value = hm(s); ed.value = localYmd(e); et.value = hm(e); }
  }
  const at = (d, t) => d ? new Date(d + 'T' + (allDay.checked ? '00:00' : (t || '09:00'))).getTime() : null;
  const setEnd = ms => { const d = new Date(ms); ed.value = localYmd(d); if (!allDay.checked) et.value = hm(d); };
  let prev = at(sd.value, st.value);
  // Like Google Calendar: moving the start moves the end by the same amount.
  const onStart = () => {
    if (!sd.value) { prev = null; return; }
    if (!st.value) st.value = '09:00';
    const s = at(sd.value, st.value), e = at(ed.value, et.value);
    setEnd(prev == null || e == null ? s + (allDay.checked ? 0 : 7200000) : e + (s - prev));
    prev = s;
  };
  const paint = () => { for (const t of [st, et]) t.hidden = allDay.checked; };
  sd.addEventListener('change', onStart); st.addEventListener('change', onStart);
  allDay.addEventListener('change', () => {
    if (!allDay.checked && sd.value) { if (!st.value) st.value = '09:00'; if (!et.value || (ed.value === sd.value && et.value <= st.value)) { ed.value = ed.value || sd.value; et.value = hm(new Date(at(sd.value, st.value) + 7200000)); } }
    prev = at(sd.value, st.value); paint();
  });
  paint();
  const clear = h('button', {class: 'btn sm ghost', type: 'button', text: 'Clear', onclick: () => { for (const x of [sd, st, ed, et]) x.value = ''; prev = null; }});
  const node = h('div', {class: 'schedule-input'},
    h('div', {class: 'sched-row'}, h('span', {class: 'sched-label', text: 'Starts'}), sd, st),
    h('div', {class: 'sched-row'}, h('span', {class: 'sched-label', text: 'Ends'}), ed, et),
    h('div', {class: 'sched-row'}, h('label', {class: 'check-inline'}, allDay, h('span', {text: 'All day'})), required ? '' : clear));
  return {
    node,
    collect() {
      if (!sd.value) { if (ed.value || st.value) throw new Error('Choose a start date, or clear the schedule'); return {}; }
      if (allDay.checked) {
        const last = ed.value || sd.value;
        if (last < sd.value) throw new Error('The end date is before the start date');
        return {all_day: true, scheduled_start: sd.value + 'T00:00:00.000Z', scheduled_end: new Date(Date.parse(last + 'T00:00:00Z') + 86400000).toISOString()};
      }
      const s = at(sd.value, st.value), e = ed.value || et.value ? at(ed.value || sd.value, et.value || st.value) : s + 7200000;
      if (e <= s) throw new Error('The end time must be after the start time');
      return {all_day: false, scheduled_start: new Date(s).toISOString(), scheduled_end: new Date(e).toISOString()};
    },
  };
}

/* ---------- Address autofill ---------- */
// Text input with a suggestion dropdown (ARIA combobox). Typing freely is always allowed.
let acSeq = 0;
function addressInput(value, onPick) {
  const listId = 'ac' + (++acSeq);
  const input = h('input', {value, autocomplete: 'off', spellcheck: false, placeholder: 'Start typing an address…', role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': listId, maxLength: 300});
  const list = h('div', {class: 'ac-list', id: listId, role: 'listbox', hidden: true});
  h('div', {class: 'ac'}, input, list);
  let timer, seq = 0, items = [], active = -1;
  const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); active = -1; };
  const choose = i => { if (onPick && items[i].street) { input.value = items[i].street; onPick(items[i]); } else input.value = items[i].label; close(); input.dispatchEvent(new Event('change')); };
  const paint = () => {
    list.replaceChildren(...(items.length ? items.map((it, i) => h('div', {role: 'option', id: listId + '-' + i, 'aria-selected': String(i === active), onmousedown: e => { e.preventDefault(); choose(i); }}, icon('pin'), h('span', {text: it.label}))) : [h('div', {class: 'ac-empty', text: 'No matches — keep typing, or just enter the address as is.'})]));
    list.hidden = false; input.setAttribute('aria-expanded', 'true');
    if (active >= 0) input.setAttribute('aria-activedescendant', listId + '-' + active); else input.removeAttribute('aria-activedescendant');
  };
  input.addEventListener('input', () => {
    clearTimeout(timer); const q = input.value.trim();
    if (q.length < 4) { close(); return; }
    timer = setTimeout(async () => { const mine = ++seq; try { const r = await api('address-search?' + qs({q})); if (mine !== seq) return; items = r; active = -1; paint(); } catch { close(); } }, 250);
  });
  input.addEventListener('keydown', e => {
    if (list.hidden || !items.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); active = (active + 1) % items.length; paint(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); active = (active - 1 + items.length) % items.length; paint(); }
    else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); choose(active); }
    else if (e.key === 'Escape') { e.stopPropagation(); close(); }
  });
  input.addEventListener('blur', () => setTimeout(close, 100));
  return input;
}

/* ---------- Address parts (billing / site) ---------- */
// Splits an older one-line address ("12 Elm St, Apt 4, Penfield, NY 14526") so it can be edited field by field.
function splitAddress(line) {
  const parts = String(line || '').split(',').map(x => x.trim()).filter(Boolean);
  if (!parts.length) return {};
  const out = {street: parts[0]}; let rest = parts.slice(1);
  if (rest.length && /^(usa|us|united states)$/i.test(rest[rest.length - 1])) rest = rest.slice(0, -1);
  const m = /^([A-Za-z .]{2,30}?)\s*(\d{5}(?:-\d{4})?)?$/.exec(rest[rest.length - 1] || '');
  if (rest.length >= 2 && m) { out.state = m[1]; out.zip = m[2] || ''; rest = rest.slice(0, -1); }
  if (rest.length) { out.city = rest.pop(); }
  if (rest.length) out.unit = rest.join(', ');
  return out;
}
const PARTS = ['street', 'unit', 'city', 'state', 'zip'];
// One address: street (with suggestions that fill the rest), unit, then city / state / ZIP on one row.
function addressParts(init = {}, title) {
  const inp = {};
  inp.unit = h('input', {value: init.unit || '', maxLength: 60, autocomplete: 'off', placeholder: 'Apt, suite or unit'});
  inp.city = h('input', {value: init.city || '', maxLength: 100, autocomplete: 'off'});
  inp.state = h('input', {value: init.state || '', maxLength: 30, autocomplete: 'off', placeholder: 'NY'});
  inp.zip = h('input', {value: init.zip || '', maxLength: 10, inputMode: 'numeric', autocomplete: 'off'});
  inp.street = addressInput(init.street || '', it => { inp.city.value = it.city || inp.city.value; inp.state.value = it.state || inp.state.value; inp.zip.value = it.zip || inp.zip.value; inp.unit.focus(); });
  const head = title ? h('div', {class: 'addr-title', text: title}) : null;
  const node = h('div', {class: 'addr'}, head, field('Street address', inp.street), field('Apartment, suite or unit (optional)', inp.unit),
    h('div', {class: 'addr-row'}, field('City', inp.city), field('State', inp.state), field('ZIP code', inp.zip)));
  return {
    node, head, inp,
    // Parts, or null when left empty. A partly filled address must at least have a street.
    collect() {
      const v = Object.fromEntries(PARTS.map(k => [k, inp[k].value.trim()]));
      if (!PARTS.some(k => v[k])) return null;
      if (!v.street) { inp.street.focus(); throw new Error('Enter the street address' + (title ? ' (' + title.toLowerCase() + ')' : '')); }
      return v;
    },
  };
}
// The "new client" address: one Billing & Site address, or two when the site is different. Typing is kept when
// the box is ticked or unticked.
function addressPair(init = {}) {
  const billing = addressParts(init.billing, 'Billing & Site Address'), site = addressParts(init.site, 'Site Address');
  const different = h('input', {type: 'checkbox'});
  const siteWrap = h('div', {class: 'addr-site', hidden: true}, site.node);
  different.addEventListener('change', () => { siteWrap.hidden = !different.checked; billing.head.textContent = different.checked ? 'Billing Address' : 'Billing & Site Address'; });
  const node = h('div', {class: 'addr-pair'}, billing.node, h('label', {class: 'check-inline addr-toggle'}, different, h('span', {text: 'Site address is different from billing address'})), siteWrap);
  return {node, collect() { const b = billing.collect(); return {billing: b, site: different.checked ? site.collect() : b}; }};
}
const billingParts = r => Object.fromEntries(PARTS.map(k => [k, r?.['billing_' + k] || '']));
const toBilling = p => Object.fromEntries(PARTS.map(k => ['billing_' + k, p ? p[k] || null : null]));
const formatParts = p => p ? [p.street, p.unit, p.city, [p.state, p.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ') : '';

/* ---------- Client search box ---------- */
// Combobox over existing clients (name, phone or email). The selected client id lives in a hidden input so
// forms read it like any other field; NEW_CLIENT means "add a new client" with the typed text as the name.
function clientPicker({allowNew = true} = {}) {
  const listId = 'cp' + (++acSeq);
  const hidden = h('input', {type: 'hidden', value: ''});
  const input = h('input', {type: 'text', autocomplete: 'off', spellcheck: false, autocapitalize: 'words', placeholder: 'Search clients by name, phone or email…', role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': listId, maxLength: 200});
  const list = h('div', {class: 'ac-list', id: listId, role: 'listbox', hidden: true});
  h('div', {class: 'ac client-picker inline-list'}, input, list, hidden);
  let items = [], active = -1, timer, seq = 0, chosen = '';
  const fire = () => hidden.dispatchEvent(new Event('change'));
  const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); active = -1; };
  const choose = i => {
    const it = items[i];
    if (it.id === NEW_CLIENT) { hidden.value = NEW_CLIENT; chosen = input.value; }
    else { hidden.value = it.id; chosen = it.name; input.value = it.name; }
    close(); fire();
  };
  const paint = () => {
    list.replaceChildren(...items.map((it, i) => h('div', {role: 'option', id: listId + '-' + i, class: it.id === NEW_CLIENT ? 'ac-new' : '', 'aria-selected': String(i === active), onmousedown: e => { e.preventDefault(); choose(i); }},
      it.id === NEW_CLIENT ? icon('plus') : initials(it.name), h('span', null, h('div', {class: 'cell-main', text: it.label || it.name}), it.sub ? h('div', {class: 'cell-sub', text: it.sub}) : null))));
    if (!items.some(it => it.id !== NEW_CLIENT)) list.prepend(h('div', {class: 'ac-empty', text: input.value.trim() ? 'No clients match.' : 'No clients on file yet.'}));
    list.hidden = false; input.setAttribute('aria-expanded', 'true');
    if (active >= 0) { input.setAttribute('aria-activedescendant', listId + '-' + active); list.children[active]?.scrollIntoView({block: 'nearest'}); }
  };
  const load = async () => {
    const q = input.value.trim(), mine = ++seq;
    let rows = [];
    try { rows = await api('customers?' + qs({q: q || null, limit: 8})); } catch { return; }
    if (mine !== seq || document.activeElement !== input) return;
    items = rows.map(r => ({id: r.id, name: r.name, sub: [r.phone, r.email].filter(Boolean).join(' · ')}));
    if (allowNew) items.push({id: NEW_CLIENT, label: !q ? 'Add new client' : rows.length ? 'Add “' + q + '” as a new client' : 'No client named “' + q + '” — Add new client'});
    active = q && rows.length ? 0 : q && allowNew ? items.length - 1 : -1;
    paint();
  };
  input.addEventListener('input', () => {
    if (hidden.value && input.value !== chosen) { hidden.value = ''; chosen = ''; fire(); }
    clearTimeout(timer); timer = setTimeout(load, 180);
  });
  input.addEventListener('focus', () => { if (!input.disabled) load(); });
  input.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !list.hidden) { e.stopPropagation(); close(); return; }
    if (list.hidden || !items.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); active = (active + 1) % items.length; paint(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); active = (active - 1 + items.length) % items.length; paint(); }
    else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); choose(active); }
  });
  input.addEventListener('blur', () => setTimeout(() => { close(); if (!hidden.value && input.value.trim() && !allowNew) input.value = ''; }, 120));
  return {
    input, hidden,
    typed: () => input.value.trim(),
    async setValue(id) { try { const c = await api('customers/' + enc(id)); hidden.value = id; chosen = input.value = c.name; } catch { hidden.value = id; } },
    disable() { input.disabled = hidden.disabled = true; },
  };
}

/* ---------- Layout chrome ---------- */
// Ten main destinations. Older pages keep their addresses (#/payments, #/reports…) and show up as tabs
// inside the destination they belong to (see GROUPS).
const NAV = [
  ['', 'home', 'Home'], ['schedule', 'calendar', 'Schedule'], ['comms', 'phone', 'Communications'], ['clients', 'users', 'Clients'],
  null, ['requests', 'inbox', 'Requests'], ['quotes', 'quote', 'Quotes'], ['jobs', 'truck', 'Jobs'], ['invoices', 'invoice', 'Invoices'],
  '', ['business', 'briefcase', 'Business'], ['settings', 'gear', 'Settings'],
];
// Secondary tabs: [route, label, feature that can switch it off].
const GROUPS = {
  '': [['', 'Today'], ['tasks', 'Tasks']],
  quotes: [['quotes', 'Quotes'], ['estimator', 'Job costing']],
  invoices: [['invoices', 'Invoices'], ['payments', 'Payments']],
  business: [['business', 'Overview'], ['reports', 'Reports'], ['marketing', 'Marketing', 'marketing'], ['time', 'Timesheets', 'timesheets'], ['expenses', 'Expenses'], ['fleet', 'Fleet', 'junk']],
  settings: [['settings', 'Settings'], ['catalog', 'Products & services', 'catalog'], ['automations', 'Automations', 'automations']],
};
const PARENT = {};
for (const [g, tabs] of Object.entries(GROUPS)) for (const [r] of tabs) PARENT[r.split('/')[0]] = g;

function buildNav() {
  const nav = $('#nav');
  for (const item of NAV) {
    if (item === null) { nav.append(h('div', {class: 'nav-label', text: 'Workflow'})); continue; }
    if (typeof item === 'string') { nav.append(item ? h('div', {class: 'nav-label', text: item}) : h('div', {class: 'nav-gap'})); continue; }
    const [path, ic, label] = item;
    nav.append(h('a', {href: '#/' + path, 'data-path': path}, icon(ic), h('span', {text: label})));
  }
  $('#menu-btn').append(icon('menu'));
  const sidebar = $('#sidebar'), scrim = $('#scrim');
  const setOpen = open => { sidebar.classList.toggle('open', open); scrim.hidden = !open; };
  $('#menu-btn').onclick = () => setOpen(true); scrim.onclick = () => setOpen(false);
  nav.addEventListener('click', e => { if (e.target.closest('a')) setOpen(false); });

  const btn = $('#create-btn'), menu = $('#create-menu');
  btn.prepend(icon('plus'));
  for (const [t, ic, label] of [['customers', 'users', 'Client'], ['requests', 'inbox', 'Request'], ['quotes', 'quote', 'Quote'], ['jobs', 'truck', 'Job'], ['invoices', 'invoice', 'Invoice'], ['expenses', 'expense', 'Expense']])
    menu.append(h('button', {type: 'button', role: 'menuitem', onclick: () => { toggle(false); setOpen(false); recordForm(t, null, {}, id => go(detailPath(t, id))); }}, icon(ic), h('span', {text: label})));
  const toggle = open => { menu.hidden = !open; btn.setAttribute('aria-expanded', open); if (open) menu.querySelector('button').focus(); };
  btn.onclick = e => { e.stopPropagation(); toggle(menu.hidden); };
  document.addEventListener('click', e => { if (!menu.hidden && !menu.contains(e.target)) toggle(false); });
  menu.addEventListener('keydown', e => { if (e.key === 'Escape') { toggle(false); btn.focus(); } });

  // Universal search: clients, jobs, quotes, invoices, payments, team, conversations, catalog… (↑/↓ to move, Enter to open)
  const input = $('#search-input'), results = $('#search-results');
  let timer, seq = 0;
  const links = () => [...results.querySelectorAll('a')];
  const highlight = i => { const a = links(); a.forEach((x, k) => { x.classList.toggle('hl', k === i); x.setAttribute('aria-selected', k === i); }); if (a[i]) { a[i].scrollIntoView({block: 'nearest'}); input.setAttribute('aria-activedescendant', a[i].id); } };
  const close = () => { results.hidden = true; input.setAttribute('aria-expanded', 'false'); };
  input.setAttribute('role', 'combobox'); input.setAttribute('aria-controls', 'search-results'); input.setAttribute('aria-expanded', 'false'); results.setAttribute('role', 'listbox');
  input.addEventListener('input', () => {
    clearTimeout(timer);
    const q = input.value.trim(); if (q.length < 2) { close(); return; }
    timer = setTimeout(async () => {
      const mine = ++seq;
      results.replaceChildren(h('p', {text: 'Searching…'})); results.hidden = false;
      try {
        const r = await api('search?' + qs({q}));
        if (mine !== seq) return;
        let n = 0;
        results.replaceChildren(...(r.groups.length ? r.groups.flatMap(g => [h('div', {class: 'search-group', text: g.label}),
          ...g.items.map(it => h('a', {href: it.href, id: 'sr-' + (n++), role: 'option'}, h('span', null, h('div', {class: 'cell-main', text: it.title}), it.sub ? h('div', {class: 'cell-sub', text: it.sub}) : '')))])
          : [h('p', {text: 'Nothing matches “' + q + '”'})]));
        results.hidden = false; input.setAttribute('aria-expanded', 'true'); highlight(0);
      } catch (e) { if (mine === seq) results.replaceChildren(h('p', {text: e.message})); }
    }, 200);
  });
  results.addEventListener('click', () => { close(); input.value = ''; });
  input.addEventListener('keydown', e => {
    const a = links(), cur = a.findIndex(x => x.classList.contains('hl'));
    if (e.key === 'ArrowDown' && a.length) { e.preventDefault(); highlight(Math.min(a.length - 1, cur + 1)); }
    else if (e.key === 'ArrowUp' && a.length) { e.preventDefault(); highlight(Math.max(0, cur - 1)); }
    else if (e.key === 'Enter') { const t = a[cur] || a[0]; if (t) { e.preventDefault(); location.hash = t.getAttribute('href'); close(); input.value = ''; input.blur(); } }
    else if (e.key === 'Escape') { close(); input.blur(); }
  });
  document.addEventListener('click', e => { if (!$('#search').contains(e.target)) close(); });
  document.addEventListener('keydown', e => { if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); input.focus(); } });
}

/* ---------- Router ---------- */
const go = path => { location.hash = '#/' + path; };
const detailPath = (t, id) => ({customers: 'clients', expenses: 'expenses'}[t] || t) + (t === 'expenses' ? '' : '/' + enc(id));
let renderSeq = 0;
async function route() {
  const seq = ++renderSeq;
  const [path, query = ''] = location.hash.replace(/^#\/?/, '').split('?');
  const [section = '', id] = path.split('/').map(decodeURIComponent);
  const params = new URLSearchParams(query);
  const crewMode = document.body.classList.contains('crew-mode');
  const parent = crewMode ? section : (PARENT[section] ?? section);
  for (const a of $('#nav').querySelectorAll('a')) a.classList.toggle('active', a.dataset.path === parent);
  const root = h('div');
  view.replaceChildren(h('div', {class: 'card card-body'}, h('div', {class: 'skeleton'}), h('div', {class: 'skeleton'}), h('div', {class: 'skeleton'})));
  try {
    const page = PAGES[section];
    if (!page) throw new Error('Page not found');
    await page(root, id, params);
    if (!crewMode && GROUPS[parent] && !id) groupTabs(root, parent, section, params);
    if (seq !== renderSeq) return;
    view.replaceChildren(root);
    document.title = (root.querySelector('h1')?.textContent || 'Jobfather') + ' · Jobfather';
  } catch (e) {
    if (seq !== renderSeq) return;
    const off = e.offline || !navigator.onLine;
    const featureOff = /feature is turned off/i.test(e.message || '');
    view.replaceChildren(h('div', {class: 'card'}, h('div', {class: 'empty'}, h('strong', {text: off ? 'No connection' : featureOff ? 'This feature is turned off' : 'Something went wrong'}), h('span', {text: off ? 'You’re offline or the signal dropped. Your work is safe — this page reloads by itself when you’re back online.' : e.message}), h('div', null, off ? btn('Try again', () => route(), 'primary') : h('a', {class: 'btn', href: '#/', text: 'Back to home'})))));
  }
}

// Secondary tabs under a page title, e.g. Business → Overview · Reports · Marketing · Timesheets…
function groupTabs(root, parent, section, params) {
  const off = new Set(ME?.featuresOff || []);
  const tabs = GROUPS[parent].filter(([, , f]) => !f || !off.has(f));
  if (tabs.length < 2) return;
  const bar = h('nav', {class: 'subtabs', 'aria-label': 'Sections'}, ...tabs.map(([r, label]) => h('a', {href: '#/' + r, class: r === section ? 'active' : '', 'aria-current': r === section ? 'page' : null, text: label})));
  const head = root.querySelector('.page-head, .detail-head');
  if (head) head.after(bar); else root.prepend(bar);
  void params;
}

/* ---------- Shared page pieces ---------- */
function pageHead(title, sub, ...actions) {
  return h('div', {class: 'page-head'}, h('div', null, h('h1', {text: title}), sub ? h('div', {class: 'sub', text: sub}) : null), h('div', {class: 'actions'}, ...actions));
}
const btn = (text, onclick, cls = '', ic) => h('button', {class: 'btn ' + cls, type: 'button', onclick}, ic ? icon(ic) : null, h('span', {text}));
function emptyState(title, text, action) { return h('div', {class: 'empty'}, h('strong', {text: title}), h('span', {text}), action ? h('div', null, action) : null); }
function crumb(href, label) { return h('a', {class: 'crumb', href}, icon('back'), h('span', {text: label})); }

// List page with status tabs, optional search and paging.
async function listPage(root, params, cfg) {
  const status = params.get('status') || '', page = Math.max(0, Number(params.get('page')) || 0), q = params.get('q') || '';
  const filterEnabled = ['clients','requests','quotes','jobs','invoices'].includes(cfg.path);
  const hasPrice = ['quotes','jobs','invoices'].includes(cfg.table);
  const filterKeys = ['sort','date_from','date_to',...(cfg.table==='customers'?['city']:['customer']),...(hasPrice?['min_price','max_price']:[]),...(cfg.table==='invoices'?['overdue']:[])];
  const filters = filterEnabled ? Object.fromEntries(filterKeys.map(k=>[k,params.get(k)||''])) : {};
  const activeFilters = Object.entries(filters).filter(([k,v])=>k!=='sort'&&v).length;
  const size = 25;
  const [rows, dash] = await Promise.all([
    api(cfg.table + '?' + qs({limit: size + 1, offset: page * size, status: status || null, q: q || null, ...(cfg.query ? cfg.query(params) : {}), ...(filterEnabled ? {...filters,sort:filters.sort||'newest'} : {})})),
    cfg.tabs ? api('dashboard') : null,
  ]);
  const more = rows.length > size; rows.length = Math.min(rows.length, size);
  root.append(pageHead(cfg.title, cfg.sub, cfg.extra ? cfg.extra() : null, cfg.newLabel ? btn(cfg.newLabel, () => recordForm(cfg.table, null, {}, id => go(detailPath(cfg.table, id))), 'primary', 'plus') : null));
  const card = h('div', {class: 'card'});
  const keep = cfg.keep ? cfg.keep(params) : {};
  const link = o => { const query = qs({...keep,...filters,status,q,...o}); return '#/' + cfg.path + (query ? '?' + query : ''); };
  if (cfg.tabs) {
    const counts = dash.status[cfg.table] || {}, total = Object.values(counts).reduce((a, b) => a + b, 0);
    const tabs = h('div', {class: 'tabs', role: 'tablist'});
    for (const [s, label] of [['', 'All'], ...cfg.tabs.map(s => [s, STATUS[cfg.table][s][0]])])
      tabs.append(h('a', {href: link({status: s}), class: s === status ? 'active' : '', role: 'tab', 'aria-selected': s === status}, h('span', {text: label}), h('span', {class: 'count', text: s ? counts[s] || 0 : total})));
    card.append(tabs);
  }
  if (cfg.views) card.append(h('div', {class: 'tabs', role: 'tablist'}, ...cfg.views(params).map(([href, label, on]) => h('a', {href, class: on ? 'active' : '', role: 'tab', 'aria-selected': on, text: label}))));
  if (cfg.search) {
    const input = h('input', {type: 'search', placeholder: 'Search by name', value: q, 'aria-label': 'Search ' + cfg.title.toLowerCase()});
    let t; input.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { location.hash = link({q: input.value.trim()}); }, 300); });
    card.append(h('div', {class: 'toolbar'}, input));
    setTimeout(() => { if (q) { input.focus(); input.setSelectionRange(q.length, q.length); } });
  }
  if (filterEnabled) {
    const opts = [['newest','Newest first'],['oldest','Oldest first'],['name_asc','Customer A–Z'],['name_desc','Customer Z–A']];
    if(hasPrice) opts.push(['price_high','Highest price'],['price_low','Lowest price']);
    const sort = h('select', {'aria-label':'Sort '+cfg.title}, ...opts.map(([value,text])=>h('option',{value,text})));
    sort.value=filters.sort||'newest';
    sort.onchange=()=>{location.hash=link({sort:sort.value,page:0});};
    const panel=h('div',{class:'card-body stack',hidden:true});
    const form=h('form',{class:'stack'}), controls={};
    const add=(key,label,type='text')=>{
      const value=filters[key]||'';
      const el=h('input',{type,value:type==='number'&&value?String(Number(value)/100):value, ...(type==='number'?{min:0,step:'0.01'}:{})});
      controls[key]=el;form.append(field(label,el));
    };
    // Jobs have no created date, so their date filter uses the job date.
    if(cfg.table==='jobs'){add('date_from','Job date from','date');add('date_to','Job date through','date');}
    else{add('date_from','Created from','date');add('date_to','Created through','date');}
    if(cfg.table==='customers')add('city','Billing city');else add('customer','Customer name');
    if(hasPrice){add('min_price','Minimum price ($)','number');add('max_price','Maximum price ($)','number');}
    if(cfg.table==='invoices'){controls.overdue=h('input',{type:'checkbox',checked:filters.overdue==='1'});form.append(h('label',{class:'field check'},controls.overdue,'Overdue only'));}
    const toggle=btn('Filters'+(activeFilters?' ('+activeFilters+')':''),()=>{panel.hidden=!panel.hidden;toggle.setAttribute('aria-expanded',String(!panel.hidden));},'','chevron');
    toggle.setAttribute('aria-expanded','false');
    form.append(h('div',{class:'actions'},h('button',{type:'submit',class:'btn primary',text:'Apply filters'}),btn('Clear filters',()=>{location.hash=link({...Object.fromEntries(filterKeys.map(k=>[k,''])),status:'',q:'',page:0});})));
    form.onsubmit=e=>{e.preventDefault();const next={};for(const [k,el] of Object.entries(controls))next[k]=el.type==='checkbox'?(el.checked?'1':''):el.type==='number'&&el.value!==''?String(Math.round(Number(el.value)*100)):el.value.trim();
      if(next.date_from&&next.date_to&&next.date_from>next.date_to)return toast('Start date must be before end date',true);
      if(next.min_price&&next.max_price&&Number(next.min_price)>Number(next.max_price))return toast('Minimum price must not exceed maximum price',true);
      location.hash=link({...next,page:0});};
    panel.append(form);card.append(h('div',{class:'toolbar'},h('div',{class:'actions'},sort,toggle)),panel);
  }
  if (!rows.length) {
    card.append(emptyState(status || q || activeFilters ? 'Nothing here' : cfg.emptyTitle, status || q || activeFilters ? 'No ' + cfg.title.toLowerCase() + ' match this view.' : cfg.emptyText, !status && !q && !activeFilters && cfg.newLabel ? btn(cfg.newLabel, () => recordForm(cfg.table, null, {}, id => go(detailPath(cfg.table, id))), 'primary', 'plus') : null));
  } else {
    const head = h('tr'); for (const c of cfg.cols) head.append(h('th', {class: (c.num ? 'num ' : '') + (c.hideSm ? 'hide-sm' : ''), text: c.label}));
    const tbody = h('tbody');
    for (const r of rows) {
      const tr = h('tr', {class: cfg.href ? 'link' : ''});
      if (cfg.href) { tr.tabIndex = 0; const go2 = () => { location.hash = cfg.href(r); }; tr.onclick = go2; tr.onkeydown = e => { if (e.key === 'Enter') go2(); }; }
      for (const c of cfg.cols) { const v = c.render(r); tr.append(h('td', {class: (c.num ? 'num ' : '') + (c.hideSm ? 'hide-sm' : '')}, v instanceof Node ? v : h('span', {text: v ?? '—'}))); }
      tbody.append(tr);
    }
    card.append(h('div', {class: 'table-wrap'}, h('table', null, h('thead', null, head), tbody)));
    if (page > 0 || more) card.append(h('div', {class: 'pager'}, h('span', {text: 'Showing ' + (page * size + 1) + '–' + (page * size + rows.length)}),
      h('div', {class: 'actions'}, h('a', {class: 'btn sm', href: link({status, q, page: page - 1}), hidden: page === 0, text: 'Previous'}), h('a', {class: 'btn sm', href: link({status, q, page: page + 1}), hidden: !more, text: 'Next'}))));
  }
  root.append(card);
}
const two = (main, sub) => h('div', null, h('div', {class: 'cell-main', text: main}), sub ? h('div', {class: 'cell-sub', text: sub}) : null);
const props = items => h('dl', {class: 'props'}, ...items.filter(Boolean).map(([k, v]) => h('div', null, h('dt', {text: k}), h('dd', null, v instanceof Node ? v : h('span', {text: v ?? '—'})))));
const card = (title, body, ...actions) => h('div', {class: 'card'}, h('div', {class: 'card-head'}, h('h3', {text: title}), actions.length ? h('div', {class: 'actions'}, ...actions) : null), body);
const clientLink = (id, name) => id ? h('a', {href: '#/clients/' + enc(id), text: name || 'View client'}) : '—';
async function patch(table, id, body, msg) { await api(table + '/' + enc(id), 'PATCH', body); toast(msg); route(); }
async function act(fn) { try { await fn(); } catch (e) { toast(e.message, true); } }

/* ---------- Pages ---------- */
const PAGES = {};

PAGES[''] = async root => {
  const now = new Date(), start = new Date(now.getFullYear(), now.getMonth(), now.getDate()), end = new Date(start.getTime() + 86400000);
  // Look back a week so multi-day jobs that started earlier still show today.
  const [d, around, recent] = await Promise.all([
    api('dashboard'),
    api('jobs?' + qs({visits: 1, scheduled_start_from: new Date(start - 7 * 86400000).toISOString(), scheduled_start_to: new Date(end.getTime() + 86400000).toISOString(), limit: 100})),
    api('requests?limit=5'),
  ]);
  const todayKey = localYmd(now), today = around.filter(j => j.status !== 'cancelled' && jobCovers(j, todayKey)).sort((a, b) => (b.all_day || 0) - (a.all_day || 0) || a.scheduled_start.localeCompare(b.scheduled_start));
  const hr = now.getHours(), greet = hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening';
  root.append(pageHead(greet, now.toLocaleDateString(undefined, {weekday: 'long', month: 'long', day: 'numeric'}), h('a', {class: 'btn', href: '#/schedule'}, icon('calendar'), h('span', {text: 'View schedule'}))));
  const kpi = (label, value, sub, href) => h('a', {class: 'card kpi', href, style: null}, h('span', {text: label}), h('strong', {class: 'mono', text: value}), h('small', {text: sub}));
  const kpis = h('div', {class: 'grid kpis'},
    kpi('Collected · 30 days', moneyShort(d.collected30dCents), 'Recorded payments', '#/payments'),
    kpi('Receivables', moneyShort(d.outstandingInvoiceCents), 'Outstanding invoice balance', '#/invoices?status=sent'),
    kpi('Approved quotes', moneyShort(d.approvedQuoteCents), (d.status.quotes.approved || 0) + ' ready to schedule', '#/quotes?status=approved'),
    kpi('Active jobs', String(d.activeJobs), 'Scheduled or in progress', '#/jobs?status=scheduled'));
  for (const a of kpis.children) a.style.textDecoration = 'none';
  root.append(kpis);

  const s = d.status;
  const col = (title, color, big, bigLabel, href, rows) => h('div', {class: 'wf-col'},
    h('h3', null, h('span', {class: 'dot b-' + color}), h('span', {text: title})),
    h('a', {class: 'wf-big mono', href}, String(big), h('small', {text: bigLabel})),
    ...rows.map(([label, n, link]) => h('a', {class: 'wf-row', href: link}, h('span', {text: label}), h('b', {class: 'mono', text: n || 0}))));
  const wf = h('div', {class: 'card'}, h('div', {class: 'card-head'}, h('h3', {text: 'Workflow'})), h('div', {class: 'workflow'},
    col('Requests', 'blue', s.requests.new || 0, 'new', '#/requests?status=new', [['Assessment', s.requests.reviewing, '#/requests?status=reviewing'], ['Converted', s.requests.quoted, '#/requests?status=quoted']]),
    col('Quotes', 'purple', s.quotes.approved || 0, 'approved', '#/quotes?status=approved', [['Draft', s.quotes.draft, '#/quotes?status=draft'], ['Awaiting response', s.quotes.sent, '#/quotes?status=sent'], ['Declined', s.quotes.declined, '#/quotes?status=declined']]),
    col('Jobs', 'green', (s.jobs.scheduled || 0) + (s.jobs.in_progress || 0), 'active', '#/jobs?status=scheduled', [['Unscheduled', s.jobs.unscheduled, '#/jobs?status=unscheduled'], ['In progress', s.jobs.in_progress, '#/jobs?status=in_progress'], ['Completed', s.jobs.completed, '#/jobs?status=completed']]),
    col('Invoices', 'amber', (s.invoices.sent || 0) + (s.invoices.partial || 0), 'awaiting payment', '#/invoices?status=sent', [['Draft', s.invoices.draft, '#/invoices?status=draft'], ['Partially paid', s.invoices.partial, '#/invoices?status=partial'], ['Paid', s.invoices.paid, '#/invoices?status=paid']])));
  wf.style.marginTop = '18px'; root.append(wf);

  const todayList = today.length ? h('div', null, ...today.map(j => h('a', {class: 'visit', href: '#/jobs/' + enc(j.id)}, (j.all_day ? h('time', null, 'All day') : h('time', null, fmtTime(j.scheduled_start), j.scheduled_end ? h('small', {text: fmtTime(j.scheduled_end)}) : null)), h('span', {class: 'bar'}), h('div', {style: null}, h('div', {class: 'cell-main', text: j.title}), h('div', {class: 'cell-sub', text: [j.customer_name, j.property_address].filter(Boolean).join(' · ')})), h('div', {class: 'actions'}, badge('jobs', j.status)))))
    : emptyState('No visits today', 'Scheduled jobs for today will appear here.', btn('Schedule a job', () => recordForm('jobs', null, {}, id => go('jobs/' + enc(id))), '', 'plus'));
  const reqList = recent.length ? h('ul', {class: 'list-plain'}, ...recent.map(r => h('li', null, h('a', {href: '#/requests/' + enc(r.id)}, two(r.customer_name || 'Client', r.description.slice(0, 70))), badge('requests', r.status))))
    : emptyState('No requests yet', 'New work requests from clients land here.');
  const grid = h('div', {class: 'grid two'}, card("Today's visits", todayList), card('Latest requests', reqList, h('a', {class: 'btn sm ghost', href: '#/requests', text: 'View all'})));
  grid.style.marginTop = '18px';
  root.append(grid);
};

PAGES.clients = async (root, id, params) => {
  if (id) return clientDetail(root, id);
  // Leads (from website/email requests, no quote or job yet) are kept apart from clients.
  const leads = params.get('leads') === '1';
  await listPage(root, params, {table: 'customers', path: 'clients', title: 'Clients', newLabel: 'New client', search: true,
    extra: () => (!leads && canDelete() ? btn('Import', importClients, '', 'upload') : null),
    query: () => ({lead: leads ? 1 : 0}), keep: () => (leads ? {leads: 1} : {}),
    views: () => [['#/clients', 'Clients', !leads], ['#/clients?leads=1', 'Leads', leads]],
    emptyTitle: leads ? 'No leads' : 'Add your first client', emptyText: leads ? 'People who sent a request from your website appear here until you quote them or book a job.' : 'Clients hold properties, requests, quotes, jobs and invoices.',
    href: r => '#/clients/' + enc(r.id),
    cols: [
      {label: 'Name', render: r => h('div', {class: 'person'}, initials(r.name), two(r.name, r.email))},
      {label: 'Phone', render: r => r.phone ? h('a', {href: 'tel:' + r.phone.replace(/[^+0-9]/g, ''), text: r.phone, onclick: e => e.stopPropagation()}) : '—'},
      {label: 'Client since', hideSm: true, render: r => fmtDate(r.created_at)},
    ]});
};
// Import from a CSV: pick a file → preview (what's new, what's already here, what's wrong) → add the new rows.
// Clients and past jobs share this; cfg says which endpoint and how to describe a row.
function importDrawer(cfg) {
  let csv = null, preview = null;
  openDrawer(cfg.title, body => {
    const file = h('input', {type: 'file', accept: '.csv,text/csv'});
    const out = h('div');
    const show = p => {
      const tag = r => r.status === 'new' ? h('span', {class: 'badge b-green', text: 'New'}) : r.status === 'duplicate' ? h('span', {class: 'badge b-gray', text: 'Skip'}) : h('span', {class: 'badge b-amber', text: 'Error'});
      const tbody = h('tbody');
      for (const r of p.rows) tbody.append(h('tr', null, h('td', {text: r.row}), h('td', null, tag(r)),
        h('td', null, ...cfg.cell(r).filter(Boolean).map((t, i) => h('div', {class: i ? 'cell-sub' : 'cell-main', text: t}))),
        h('td', {text: [r.reason, ...r.warnings].filter(Boolean).join('. ') || cfg.extra(r)})));
      const s = n => n === 1 ? '' : 's';
      out.replaceChildren(
        h('div', {class: 'note ' + (p.new ? 'ok' : 'warn'), text: cfg.headline(p) + ' ' + (p.duplicates ? p.duplicates + ' already in Jobfather (or repeated in the file) will be skipped. ' : '') + (p.errors ? p.errors + ' row' + s(p.errors) + ' can’t be imported. ' : '') + (p.warnings ? p.warnings + ' row' + (p.warnings === 1 ? ' has' : 's have') + ' something to check.' : '')}),
        h('div', {class: 'table-wrap', style: 'margin-top:12px'}, h('table', null, h('thead', null, h('tr', null, h('th', {text: 'Row'}), h('th', {text: ''}), h('th', {text: cfg.column}), h('th', {text: 'Notes'}))), tbody)));
    };
    file.onchange = () => act(async () => {
      out.replaceChildren(h('div', {class: 'note', text: 'Checking the file…'})); preview = null;
      const f = file.files[0]; if (!f) { out.replaceChildren(); return; }
      if (f.size > 2000000) throw new Error('That file is too big. Split it into files under 2 MB.');
      csv = await f.text();
      try { preview = await api(cfg.path, 'POST', {csv}); show(preview); }
      catch (e) { out.replaceChildren(h('div', {class: 'note error', text: e.message})); }
    });
    body.append(h('div', {class: 'note', text: cfg.help}), field('CSV file', file),
      out);
    return async () => {
      if (!preview) throw new Error('Choose a CSV file first');
      if (!preview.new) throw new Error('There’s nothing new to add from this file');
      const r = await api(cfg.path, 'POST', {csv, commit: true});
      toast(cfg.done(r));
      route();
    };
  }, cfg.title);
}
const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
const importClients = () => importDrawer({title: 'Import clients', path: 'customers/import', column: 'Client',
  help: 'Upload a CSV with a header row. Recognised columns: Name (or First Name and Last Name), Company, Phone, Email, Street Address, Unit, City, State, Zip, Notes, Lead Source, Other Addresses (separated by |) and Client Since. Clients already in Jobfather (same phone or email) are skipped. No one is texted or emailed.',
  cell: r => [r.name || '—', [r.phone, r.email].filter(Boolean).join(' · '), r.address],
  extra: r => r.otherAddresses.length ? '+' + r.otherAddresses.length + ' more address' + (r.otherAddresses.length > 1 ? 'es' : '') : '',
  headline: p => plural(p.new, 'new client') + ' will be added.', done: r => plural(r.added, 'client') + ' imported'});
const importJobs = () => importDrawer({title: 'Import past jobs', path: 'jobs/import', column: 'Job',
  help: 'Upload a CSV with a header row, one row per job. Needed: Client (or Name) and Date. Also read: Phone, Email, Street Address, City, State, Zip, Service, Price, Payment Method, Scrap Income, Lead Source and Notes. Addresses are saved as service addresses (new clients get no billing address). Scrap income is recorded on the job as revenue, not charged to the client. Each job is added as completed, with a paid invoice and payment, or an open invoice when the payment method says “Not paid” (no invoice for $0 or “Free”). Clients are matched by phone, email or name, and added if they’re new. No one is texted, emailed or reminded, and nothing goes on the calendar.',
  cell: r => [(r.title || 'Job') + ' · ' + (r.date ? fmtDate(r.date + 'T12:00:00') : '—') + (r.endDate ? ' – ' + fmtDate(r.endDate + 'T12:00:00') : ''), (r.client || '—') + (r.clientMatch === 'New client' ? ' (new client)' : ''), r.address],
  extra: r => r.priceCents != null ? money(r.priceCents) + ' · ' + r.payment + (r.scrapCents ? ' · Scrap ' + money(r.scrapCents) : '') : '',
  headline: p => plural(p.new, 'job') + ' will be added' + (p.newClients ? ', with ' + plural(p.newClients, 'new client') : '') + ': ' + money(p.paidCents) + ' paid' + (p.unpaidCents ? ', ' + money(p.unpaidCents) + ' still owed' : '') + (p.scrapCents ? ', plus ' + money(p.scrapCents) + ' scrap income' : '') + '.',
  done: r => plural(r.added, 'job') + ' imported'});
// Mileage: the job's route stop by stop (prefilled home base → job → dump → home base), road miles per leg and the
// cost at $1/mile. Saving records it as the job's "Fuel & mileage" cost (saving again updates that cost).
async function mileageCard(j) {
  const r = await api('jobs/' + enc(j.id) + '/route');
  let stops = r.stops.map(x => ({...x})), legs = null, timer = null, seq = 0;
  const OTHER = '__other__';
  const list = h('ol', {class: 'route-stops'}), totalBox = h('div', {class: 'route-total'}), problem = h('div');
  const roleOf = i => i === 0 ? 'Start' : i === stops.length - 1 ? 'End' : 'Stop ' + i;
  // Short street for telling apart places with the same name (e.g. two client addresses).
  const street = a => String(a || '').split(',')[0];
  const dupe = new Set(r.places.map(p => p.label).filter((l, i, a) => a.indexOf(l) !== i));
  const optText = p => p.label + (dupe.has(p.label) ? ' · ' + street(p.address) : '');
  const preview = () => { clearTimeout(timer); legs = null; paintLegs(); totalBox.replaceChildren(h('span', {class: 'muted', text: 'Working out the miles…'}));
    timer = setTimeout(async () => {
      const n = ++seq;
      try { const p = await api('jobs/' + enc(j.id) + '/route/preview', 'POST', {stops}); if (n !== seq) return; legs = p.legs; paintLegs(); showTotal(p); }
      catch (e) { if (n === seq) { totalBox.replaceChildren(); problem.replaceChildren(h('div', {class: 'note error', text: e.message})); } }
    }, 350); };
  const showTotal = p => {
    problem.replaceChildren(p.problem ? h('div', {class: 'note error', text: p.problem}) : '');
    totalBox.replaceChildren(h('div', null, h('div', {class: 'route-total-label', text: 'Total mileage'}), h('div', {class: 'route-total-value mono', text: p.miles + ' mi · ' + money(p.costCents)}), h('div', {class: 'cell-sub', text: 'at ' + money(p.rateCents) + ' per mile'})), save);
  };
  // The miles of each leg sit between the two stops they join.
  const paintLegs = () => list.querySelectorAll('.route-leg').forEach((el, i) => {
    const l = legs?.[i];
    el.querySelector('.route-leg-miles').textContent = !legs ? '…' : !l ? '' : l.source === 'next' ? 'counted on the next job' : l.miles == null ? 'route not found' : l.miles + ' mi' + (l.source === 'estimate' ? ' (est.)' : '');
    el.classList.toggle('bad', !!legs && !!l && l.miles == null && l.source !== 'next');
  });
  const render = () => {
    const rows = [];
    stops.forEach((st, i) => {
      // Places are picked by position (a "Next job" can share an address with another place).
      const same = p => p.address === st.address && (p.nextJobId || null) === (st.nextJobId || null);
      let pi = r.places.findIndex(p => same(p) && p.label === st.label); if (pi < 0) pi = r.places.findIndex(same);
      const known = pi >= 0, place = known ? r.places[pi] : null;
      const sel = h('select', {class: 'route-select', 'aria-label': roleOf(i) + ' place'}, ...r.places.map((p, k) => h('option', {value: 'p' + k, text: optText(p)})), h('option', {value: OTHER, text: 'Other address…'}));
      sel.value = known ? 'p' + pi : OTHER;
      const other = h('input', {type: 'text', placeholder: 'Street, town, state ZIP', value: known ? '' : st.address, hidden: known, maxLength: 300});
      const addr = h('div', {class: 'route-addr', text: known ? place.address : '', hidden: !known});
      sel.onchange = () => {
        if (sel.value === OTHER) { other.hidden = false; addr.hidden = true; other.focus(); stops[i] = {label: null, address: other.value.trim()}; return; }
        const p = r.places[Number(sel.value.slice(1))]; stops[i] = {label: p.label, address: p.address, ...(p.nextJobId ? {nextJobId: p.nextJobId} : {})}; render(); preview();
      };
      other.onchange = () => { stops[i] = {label: null, address: other.value.trim()}; if (stops[i].address) preview(); };
      const move = d => { const k = i + d; [stops[i], stops[k]] = [stops[k], stops[i]]; render(); preview(); };
      const kind = st.nextJobId ? 'next' : /\(dump\)/.test(place?.label || '') ? 'dump' : place?.label === 'Home base' ? 'home' : place?.label === 'This job' ? 'job' : 'other';
      const iconBtn = (t, label, fn, cls = '') => h('button', {type: 'button', class: 'route-icon ' + cls, 'aria-label': label, title: label, text: t, onclick: fn});
      rows.push(h('li', {class: 'route-stop k-' + kind},
        h('span', {class: 'route-dot', 'aria-hidden': 'true', text: i === 0 ? 'S' : i === stops.length - 1 ? 'E' : String(i)}),
        h('div', {class: 'route-body'}, h('div', {class: 'route-role', text: roleOf(i)}), sel, addr, other),
        h('div', {class: 'route-btns'}, i > 0 ? iconBtn('↑', 'Move up', () => move(-1)) : '', i < stops.length - 1 ? iconBtn('↓', 'Move down', () => move(1)) : '',
          stops.length > 2 ? iconBtn('✕', 'Remove stop', () => { stops.splice(i, 1); render(); preview(); }, 'danger') : '')));
      if (i < stops.length - 1) rows.push(h('li', {class: 'route-leg', 'aria-label': 'Distance'}, h('span', {class: 'route-leg-miles'})));
    });
    list.replaceChildren(...rows); paintLegs();
  };
  // A new stop goes at the bottom (after the last address), so it becomes the End — except before a "Next job" End,
  // which has to stay last. It starts as the dump; tap its name to change it.
  const addStop = btn('Add stop', () => {
    const dump = r.places.find(p => /\(dump\)/.test(p.label)) || r.places[0];
    const at = stops.at(-1)?.nextJobId ? stops.length - 1 : stops.length;
    stops.splice(at, 0, {label: dump.label, address: dump.address}); render(); preview();
    const row = list.querySelectorAll('.route-stop')[at]; row?.scrollIntoView({behavior: 'smooth', block: 'nearest'}); row?.querySelector('.route-select')?.focus();
  }, 'sm', 'plus');
  const save = btn(r.saved ? 'Update mileage cost' : 'Save as job cost', () => act(async () => {
    if (stops.some(x => !x.address)) throw new Error('Fill in every stop’s address');
    if (stops.slice(0, -1).some(x => x.nextJobId)) throw new Error('“Next job” can only be the End stop. The route ends there and that job’s mileage starts from it.');
    const s2 = await api('jobs/' + enc(j.id) + '/route', 'POST', {stops});
    toast('Mileage saved: ' + s2.miles + ' mi, ' + money(s2.costCents) + ' job cost'); route(); }), 'primary');
  const status = r.saved
    ? h('div', {class: 'route-status' + (r.saved.costCents == null ? ' warn' : ''), text: r.saved.costCents != null ? 'Saved ' + fmtDate(r.saved.updatedAt) + ' · ' + money(r.saved.costCents) + ' in Job costs' : 'Saved ' + fmtDate(r.saved.updatedAt) + ', but its job cost was removed. Save again to add it back.'})
    : h('div', {class: 'route-status', text: 'Not saved yet. Check the route, then save it to add the mileage to Job costs.'});
  // Same-day jobs: ending at "Next job" stops this job's miles at the stop before; the next job starts from there.
  const nexts = r.places.filter(p => p.nextJobId).length;
  const tip = r.continuesFrom ? h('div', {class: 'note', text: 'Continues from ' + r.continuesFrom.name + '’s job: this route starts where that job ended (' + r.continuesFrom.from + '), so no miles are counted twice.'})
    : nexts ? h('div', {class: 'hint', text: 'Going straight on to another job today? Set the End to “Next job”. This job’s miles stop at the stop before it (the job or the dump), and the next job’s mileage starts from there.'}) : '';
  render(); preview();
  const c = card('Mileage', h('div', {class: 'card-body stack'}, status, tip, list, h('div', null, addStop), problem, totalBox));
  c.id = 'mileage-card'; return c;
}
// Job page: jump to a section whose cost lands in Job costs (Mileage, Time on this job) and highlight it.
function goToCard(id) {
  const c = document.getElementById(id);
  if (!c) return toast('That section isn’t available on this job.', true);
  c.scrollIntoView({behavior: 'smooth', block: 'start'}); c.classList.add('flash'); setTimeout(() => c.classList.remove('flash'), 1600);
}
// Dump costs (up to 5 amounts at once, 5 per job in all) or another cost (amount + what it was for) on a job.
function costForm(j, e, kind, room = 5) {
  kind = kind || (/dump|dispos/i.test(e?.category || '') ? 'dump' : 'other');
  const dump = kind === 'dump';
  const moneyBox = v => { const c = h('input', {type: 'number', min: '0', step: '0.01', inputMode: 'decimal', value: v != null ? (v / 100).toFixed(2) : ''}); h('div', {class: 'money-input'}, c); return c; };
  const cents = el => { if (el.value === '') return null; const n = Math.round(Number(el.value) * 100); if (!Number.isFinite(n) || n < 0) throw new Error('Check the amounts'); return n; };
  openDrawer(e ? 'Edit ' + (dump ? 'dump cost' : 'other cost') : dump ? 'Add dump costs' : 'Add other cost', body => {
    if (dump && !e) {
      // One box per dump trip; more can be added up to the job's remaining room (5 dump costs per job).
      const boxes = [], list = h('div', {class: 'stack'});
      const more = btn('Add another amount', () => addBox(), 'sm', 'plus');
      const addBox = () => { if (boxes.length >= room) return; const b = moneyBox(); boxes.push(b); list.append(field('Dump ' + boxes.length + ' amount', b)); more.hidden = boxes.length >= room; b.focus(); };
      body.append(list, h('div', {class: 'actions'}, more), h('div', {class: 'hint', text: room < 5 ? 'This job can take ' + room + ' more dump cost' + (room === 1 ? '' : 's') + ' (5 per job).' : 'Up to 5 dump costs per job.'}));
      addBox();
      return async () => {
        const amounts = boxes.map(cents).filter(v => v != null);
        if (!amounts.length) throw new Error('Enter at least one amount');
        for (const a of amounts) await api('expenses', 'POST', {job_id: j.id, category: 'Dump / disposal fees', amount_cents: a});
        toast(amounts.length === 1 ? 'Dump cost added' : amounts.length + ' dump costs added'); route();
      };
    }
    const amt = moneyBox(e?.amount_cents); amt.required = true;
    const what = h('input', {type: 'text', maxLength: 80, placeholder: 'e.g. Equipment rental, supplies', value: e && !dump ? e.category.replace(/^Other(:\s*)?/, '') : ''});
    body.append(field('Amount', amt), dump ? '' : field('What was it for? (optional)', what));
    return async () => {
      const c = cents(amt); if (c == null) throw new Error('Enter the amount');
      const b2 = {amount_cents: c, category: dump ? 'Dump / disposal fees' : (what.value.trim() ? 'Other: ' + what.value.trim() : 'Other')};
      if (e) await api('expenses/' + enc(e.id), 'PATCH', b2); else await api('expenses', 'POST', {job_id: j.id, ...b2});
      toast(e ? 'Cost updated' : 'Cost added'); route();
    };
  }, e ? 'Save' : dump ? 'Add dump costs' : 'Add cost');
}
async function clientDetail(root, id) {
  const c = await api('customers/' + enc(id));
  const [props_, reqs, quotes, jobs, invoices] = await Promise.all(['properties', 'requests', 'quotes', 'jobs', 'invoices'].map(t => api(t + '?' + qs({customer_id: id, limit: 100}))));
  const newMenu = dropdown('New', [['Property', () => recordForm('properties', null, {customer_id: id})], ['Request', () => recordForm('requests', null, {customer_id: id}, x => go('requests/' + enc(x)))], ['Quote', () => recordForm('quotes', null, {customer_id: id, total_cents: 0}, x => go('quotes/' + enc(x)))], ['Job', () => recordForm('jobs', null, {customer_id: id}, x => go('jobs/' + enc(x)))]]);
  root.append(crumb('#/clients', 'Clients'));
  root.append(h('div', {class: 'detail-head'}, h('div', {class: 'detail-title'}, initials(c.name, true), h('div', null, h('h1', {text: c.name}), h('div', {class: 'meta'}, c.lead ? h('span', {class: 'badge b-amber', text: 'Lead'}) : null, h('span', {text: (c.lead ? 'Lead since ' : 'Client since ') + fmtDate(c.created_at)})))),
    h('div', {class: 'actions'}, (window.JFComms && window.JFComms.contactButtons(c)) || (c.phone ? h('a', {class: 'btn', href: 'tel:' + c.phone.replace(/[^+0-9]/g, '')}, icon('phone'), h('span', {text: 'Call'})) : null), c.email ? h('a', {class: 'btn', href: 'mailto:' + c.email}, icon('mail'), h('span', {text: 'Email'})) : null, btn('Edit', () => recordForm('customers', c), '', 'edit'), newMenu, deleteButton('Delete', 'Delete ' + c.name + '? Their requests, service addresses and client hub links are removed; texts and emails stay in Communications. This can’t be undone.', 'customers/' + enc(c.id), () => { toast(c.name + ' deleted'); go('clients'); }))));
  const owed = invoices.filter(i => ['sent', 'partial'].includes(i.status)).reduce((n, i) => n + i.total_cents - i.paid_cents, 0);
  const rowsOf = (items, type, render) => items.length ? h('ul', {class: 'list-plain'}, ...items.map(x => h('li', null, h('a', {href: '#/' + type + '/' + enc(x.id)}, render(x)), badge(type, x.status)))) : h('div', {class: 'empty', text: 'None yet'});
  const main = h('div', {class: 'stack'},
    card('Properties', props_.length ? h('ul', {class: 'list-plain'}, ...props_.map(p => h('li', null, h('span', {class: 'person'}, icon('pin'), h('span', {text: p.address})), h('div', {class: 'actions'}, h('button', {class: 'btn sm ghost', type: 'button', text: 'Edit', onclick: () => recordForm('properties', p)}), canDelete() ? btn('Remove', () => { if (!confirm('Remove ' + p.address + '?')) return; act(async () => { await api('properties/' + enc(p.id) + '/delete', 'POST', {}); toast('Address removed'); route(); }); }, 'sm ghost danger') : null)))) : h('div', {class: 'empty', text: 'No properties yet'}), btn('Add property', () => recordForm('properties', null, {customer_id: id}), 'sm', 'plus')),
    card('Requests', rowsOf(reqs, 'requests', r => two(r.description.slice(0, 80), fmtDate(r.created_at)))),
    card('Quotes', rowsOf(quotes, 'quotes', q => two('Quote #' + docNo(q) + ' · ' + money(q.total_cents), q.property_address || fmtDate(q.created_at)))),
    card('Jobs', rowsOf(jobs, 'jobs', j => two(j.title, jobWhen(j)))),
    card('Invoices', rowsOf(invoices, 'invoices', i => two('Invoice #' + docNo(i) + ' · ' + money(i.total_cents), i.job_title))));
  const side = h('div', {class: 'stack'},
    card('Contact information', h('div', {class: 'card-body'}, props([['Name', c.name], ['Phone', c.phone ? h('a', {href: 'tel:' + c.phone.replace(/[^+0-9]/g, ''), text: c.phone}) : '—'], ['Email', c.email ? h('a', {href: 'mailto:' + c.email, text: c.email}) : '—'], ['Billing address', c.billing_street ? h('span', {class: 'addr-lines'}, h('span', {text: [c.billing_street, c.billing_unit].filter(Boolean).join(', ')}), h('br'), h('span', {text: [c.billing_city, [c.billing_state, c.billing_zip].filter(Boolean).join(' ')].filter(Boolean).join(', ')})) : h('button', {class: 'btn sm ghost', type: 'button', text: 'Add billing address', onclick: () => recordForm('customers', c)})]]))),
    hubCard(c),
    card('Billing', h('div', {class: 'card-body'}, props([['Current balance', h('strong', {class: 'mono', text: money(owed)})], ['Lifetime invoiced', money(invoices.filter(i => i.status !== 'void').reduce((n, i) => n + i.total_cents, 0))], ['Lifetime paid', money(invoices.reduce((n, i) => n + i.paid_cents, 0))]]))));
  root.append(h('div', {class: 'grid detail'}, main, side));
  if (window.JFCatalog) await window.JFCatalog.fieldsCard('customer', c.id, side);
  if (window.JFMarketing) await window.JFMarketing.clientCards(c, main, side).catch(e => console.error(e));
  if (window.JFBilling) await window.JFBilling.clientCards(c, main, side).catch(e => console.error(e));
  if (window.JFRecords) await window.JFRecords.clientCards(c, main, side).catch(e => console.error(e));
  if (window.JFComms) await window.JFComms.clientTimeline(main, c);
}
function hubCard(c) {
  const body = h('div', {class: 'card-body'}, h('p', {class: 'cell-sub', text: 'Loading…'}));
  api('customers/' + enc(c.id) + '/hub').then(s => {
    body.replaceChildren(h('p', {class: 'cell-sub', text: 'A private page where ' + c.name.split(' ')[0] + ' can approve quotes, pay invoices, see appointments and request work.'}),
      props([['Active links', String(s.activeLinks)], ['Last opened', s.lastOpened ? fmtDateTime(s.lastOpened) : 'Never']]),
      h('div', {class: 'actions'}, btn('Get link', () => act(async () => { const r = await api('customers/' + enc(c.id) + '/hub-link', 'POST', {}); showLinkDrawer('Client hub link', r.url, 'Send this link to ' + c.name + '.'); }), 'sm', 'link'),
        s.activeLinks ? btn('Cancel all links', () => act(async () => { if (!confirm('Cancel every client hub link sent to ' + c.name + '? Old links stop working immediately.')) return; await api('customers/' + enc(c.id) + '/hub-revoke', 'POST', {}); toast('Links cancelled'); route(); }), 'sm ghost') : null));
    body.querySelector('.actions').style.marginTop = '12px';
  }).catch(() => body.replaceChildren(h('p', {class: 'cell-sub', text: 'Client hub unavailable'})));
  return card('Client hub', body);
}
function dropdown(label, items) {
  const menu = h('div', {class: 'menu', role: 'menu', hidden: true});
  const b = h('button', {class: 'btn primary', type: 'button', 'aria-haspopup': 'menu'}, icon('plus'), h('span', {text: label}), icon('chevron'));
  for (const [text, fn] of items) menu.append(h('button', {type: 'button', role: 'menuitem', text, onclick: () => { menu.hidden = true; fn(); }}));
  b.onclick = e => { e.stopPropagation(); menu.hidden = !menu.hidden; };
  document.addEventListener('click', () => { menu.hidden = true; });
  return h('div', {class: 'dropdown'}, b, menu);
}

// Customer photos kept with a request (loaded from Gmail or the website when opened). Tap to open full size.
function photoGrid(list, what) {
  return h('div', {class: 'stack'}, h('div', {class: 'cell-sub', text: list.length + ' photo' + (list.length > 1 ? 's ' : ' ') + what}),
    h('div', {class: 'photo-strip'}, ...list.map(p => h('a', {href: '/api/request-photos/' + enc(p.id), target: '_blank', rel: 'noopener', title: p.filename || 'Photo'},
      h('img', {src: '/api/request-photos/' + enc(p.id), alt: p.filename || 'Customer photo', loading: 'lazy', onerror: e => { e.target.replaceWith(h('span', {class: 'cell-sub', text: 'Photo unavailable'})); }})))));
}
PAGES.requests = async (root, id, params) => {
  if (id) {
    const r = await api('requests/' + enc(id));
    root.append(crumb('#/requests', 'Requests'));
    const c = await api('customers/' + enc(r.customer_id)).catch(() => ({}));
    const actions = [btn('Edit', () => recordForm('requests', r), '', 'edit'), deleteButton('Delete', 'Delete this request from ' + (r.customer_name || 'this client') + '? Its photos are removed too' + (r.status === 'quoted' ? '; any quote made from it is kept' : '') + '. This can’t be undone.', 'requests/' + enc(r.id), () => { toast('Request deleted'); go('requests'); })];
    // A website lead becomes a client here; the same step fills in a draft quote from the request.
    if (c.lead || ['new', 'reviewing'].includes(r.status)) actions.push(btn(c.lead ? 'Convert to client' : 'Convert to quote', () => requestToClient(r, c), 'primary', c.lead ? 'users' : null));
    if (r.status === 'new') actions.unshift(btn('Mark as assessment', () => act(() => patch('requests', r.id, {status: 'reviewing'}, 'Request moved to assessment'))));
    root.append(h('div', {class: 'detail-head'}, h('div', null, h('div', {class: 'detail-title'}, h('h1', {text: 'Request from ' + (r.customer_name || 'client')})), h('div', {class: 'detail-title'}, h('div', {class: 'meta'}, badge('requests', r.status), c.lead ? h('span', {class: 'badge b-amber', text: 'Lead'}) : null, h('span', {text: 'Received ' + fmtDate(r.created_at)})))), h('div', {class: 'actions'}, ...actions)));
    let photos = []; try { photos = JSON.parse(r.photos || '[]'); } catch {}
    // Photos saved with the request (from the form's email) replace the plain links.
    const saved = await api('requests/' + enc(r.id) + '/photos').catch(() => []);
    if (saved.length) photos = [];
    const tel = c.phone ? h('a', {href: 'tel:' + c.phone.replace(/[^+0-9]/g, ''), text: c.phone}) : '—';
    const details = h('div', {class: 'card-body'}, h('p', {class: 'request-text', text: r.description}),
      photos.length ? h('div', {class: 'photo-links'}, h('div', {class: 'cell-sub', text: photos.length + ' photo' + (photos.length > 1 ? 's' : '') + ' from the customer'}), ...photos.map((u, i) => h('a', {class: 'btn sm', href: u, target: '_blank', rel: 'noopener noreferrer'}, icon('right'), h('span', {text: 'Photo ' + (i + 1)})))) : null);
    if (saved.length) details.append(photoGrid(saved, 'from the customer'));
    if (r.email_link) details.append(h('p', null, h('a', {class: 'btn sm ghost', href: r.email_link, target: '_blank', rel: 'noopener noreferrer'}, icon('right'), h('span', {text: 'Open the original email in Gmail'}))));
    root.append(h('div', {class: 'grid detail'}, card('What they need', details),
      card('Contact', h('div', {class: 'card-body'}, props([['Client', clientLink(r.customer_id, r.customer_name)], ['Phone', tel], ['Email', c.email ? h('a', {href: 'mailto:' + c.email, text: c.email}) : '—'], ['Location', r.location || '—'],
        ['Came from', r.source === 'website' ? (r.email_link ? 'Website quote form (read from email)' : 'Website quote form') : r.source === 'hub' ? 'Client hub' : 'Entered in Jobfather'], r.referral ? ['How they found us', r.referral] : null,
        r.sms_consent == null ? null : ['Text messages', r.sms_consent ? 'Agreed to receive texts' : 'Did not opt in — call or email']])))));
    return;
  }
  await listPage(root, params, {table: 'requests', path: 'requests', title: 'Requests', newLabel: 'New request', tabs: ['new', 'reviewing', 'quoted', 'closed'],
    emptyTitle: 'No requests yet', emptyText: 'Capture incoming work before it becomes a quote.', href: r => '#/requests/' + enc(r.id),
    cols: [{label: 'Client', render: r => h('div', {class: 'person'}, initials(r.customer_name), two(r.customer_name, r.description.slice(0, 60)))}, {label: 'Source', hideSm: true, render: r => r.source === 'website' ? h('span', {class: 'badge b-purple', text: 'Website'}) : h('span', {class: 'cell-sub', text: 'Manual'})}, {label: 'Received', hideSm: true, render: r => fmtDate(r.created_at) + (r.location ? ' · ' + r.location : '')}, {label: 'Status', render: r => badge('requests', r.status)}]});
  const site = await api('integrations/website').catch(() => null);
  const live = site?.last;
  const note = h('div', {class: 'note intake-note'}, icon('inbox'), h('div', null,
    h('strong', {text: 'Website quote requests land here automatically.'}),
    h('span', {text: ' When someone fills out “Get A Quote” on garbagegladiators.org, a new request appears under New with their description, town, photos and how they found you. The client is matched by email or phone, or created. The usual email notification still arrives too. Phone calls, texts and Thumbtack leads: add them with New request.'}),
    h('div', {class: 'cell-sub'}, live ? 'Last website request: ' + fmtDateTime(live.at) + '.' : 'No website requests received yet — check Settings → Integrations → Website quote form.', ' ', h('a', {href: '#/settings/integrations', text: 'Connection settings'}))));
  root.querySelector('.page-head').after(note);
};

PAGES.quotes = async (root, id, params) => {
  if (id) return quoteDetail(root, id);
  await listPage(root, params, {table: 'quotes', path: 'quotes', title: 'Quotes', newLabel: 'New quote', tabs: ['draft', 'sent', 'approved', 'declined'],
    emptyTitle: 'No quotes yet', emptyText: 'Build quotes with line items and optional add-ons.', href: r => '#/quotes/' + enc(r.id),
    cols: [{label: 'Client', render: r => h('div', {class: 'person'}, initials(r.customer_name), two(r.customer_name, r.property_address || 'Quote #' + docNo(r)))}, {label: 'Created', hideSm: true, render: r => fmtDate(r.created_at)}, {label: 'Status', render: r => badge('quotes', r.status)}, {label: 'Total', num: true, render: r => money(r.total_cents)}]});
};
async function quoteDetail(root, id) {
  const [q, items, jobs] = await Promise.all([api('quotes/' + enc(id)), api('quote_line_items?' + qs({quote_id: id, limit: 100})), api('jobs?' + qs({quote_id: id, limit: 1}))]);
  const draft = q.status === 'draft';
  // An approved quote stays editable until its job is billed; the job (and a draft invoice) follow the changes.
  const jobInvoices = jobs.length ? await api('invoices?' + qs({job_id: jobs[0].id, limit: 20})).catch(() => []) : [];
  const billed = jobInvoices.some(i => ['sent', 'partial', 'paid'].includes(i.status));
  const editable = draft || (q.status === 'approved' && !billed);
  const counted = items.filter(i => !i.optional || i.selected), lineTotal = i => Math.round(i.quantity * i.unit_price_cents);
  const subtotal = counted.reduce((n, i) => n + lineTotal(i), 0);
  const actions = [];
  actions.push(h('a', {class: 'btn', href: '/print/quote/' + enc(q.id), target: '_blank', rel: 'noopener'}, icon('quote'), h('span', {text: 'Print / PDF'})));
  if (draft) actions.push(btn('Edit', () => recordForm('quotes', q), '', 'edit'), btn('Send to client', () => sendQuoteDrawer(q), 'primary', 'send'));
  else if (editable) actions.push(btn('Edit', () => recordForm('quotes', q), '', 'edit'));
  if (q.status === 'sent') actions.push(btn('Revise', () => act(async () => { await api('quotes/' + enc(q.id) + '/revise', 'POST', {}); toast('Quote is a draft again — make changes, then send the new version'); route(); }), '', 'edit'), btn('Resend', () => sendQuoteDrawer(q), '', 'send'), dropdown('Record response', [['Client approved (in person / by phone)', () => act(() => patch('quotes', q.id, {status: 'approved'}, 'Quote approved'))], ['Client declined', () => act(() => patch('quotes', q.id, {status: 'declined'}, 'Quote declined'))]]));
  if (['draft', 'sent', 'approved'].includes(q.status) && !jobs.length) actions.push(btn('Convert to job', () => convertQuote(q, items), 'gold', 'truck'));
  if (jobs.length) actions.push(h('a', {class: 'btn', href: '#/jobs/' + enc(jobs[0].id)}, icon('truck'), h('span', {text: 'View job'})));
  if (['declined', 'expired'].includes(q.status)) actions.push(btn('Revise and resend', () => act(async () => { await api('quotes/' + enc(q.id) + '/revise', 'POST', {}); toast('Quote reopened as a new version'); route(); })));
  // Quotes with a job can't be deleted; the server also keeps signed quotes and ones with a deposit.
  actions.push(deleteButton('Delete', 'Delete quote #' + docNo(q) + ' for ' + (q.customer_name || 'this client') + '? Its line items and history are removed. This can’t be undone.', 'quotes/' + enc(q.id), () => { toast('Quote #' + docNo(q) + ' deleted'); go(q.request_id ? 'requests/' + enc(q.request_id) : 'quotes'); }, 'ghost danger', jobs.length ? 'This quote has a job, so it can’t be deleted. If the job was a mistake, delete the job first, then the quote.' : null));
  root.append(crumb('#/quotes', 'Quotes'));
  root.append(h('div', {class: 'detail-head'}, h('div', null, h('h1', {text: 'Quote #' + docNo(q)}), h('div', {class: 'detail-title'}, h('div', {class: 'meta'}, badge('quotes', q.status), h('span', {text: 'for '}), clientLink(q.customer_id, q.customer_name)))), h('div', {class: 'actions'}, ...actions)));

  const tbody = h('tbody');
  for (const it of items) {
    const off = it.optional && !it.selected;
    tbody.append(h('tr', {class: it.optional ? 'optional-row' + (off ? ' off' : '') : ''},
      h('td', null, h('span', {class: 'cell-main', text: it.description}), it.optional ? h('span', {class: 'tag', text: 'Optional'}) : null),
      h('td', {class: 'num', text: String(it.quantity)}), h('td', {class: 'num', text: money(it.unit_price_cents)}), h('td', {class: 'num', text: off ? '—' : money(lineTotal(it))}),
      h('td', {class: 'num'}, editable ? h('div', {class: 'actions'}, it.optional ? btn(it.selected ? 'Remove' : 'Include', () => act(async () => { await api('quote_line_items/' + enc(it.id), 'PATCH', {selected: !it.selected}); await api('workflows/quote-recalculate', 'POST', {id: q.id}); route(); }), 'sm') : null, btn('Edit', () => lineItemForm(q, it, items.length), 'sm ghost'), btn('Remove', () => act(async () => { if (!confirm('Remove “' + it.description.slice(0, 60) + '” from the quote?')) return; await api('quote_line_items/' + enc(it.id) + '/delete', 'POST', {}); toast('Line item removed'); route(); }), 'sm ghost danger')) : null)));
  }
  const table = items.length ? h('div', {class: 'table-wrap'}, h('table', null, h('thead', null, h('tr', null, h('th', {text: 'Product / service'}), h('th', {class: 'num', text: 'Qty'}), h('th', {class: 'num', text: 'Unit price'}), h('th', {class: 'num', text: 'Total'}), h('th', {class: 'num', text: ''}))), tbody))
    : emptyState('No line items', editable ? 'Add services like truck loads, appliance haul-away or labor hours.' : 'This quote was priced as a single total.');
  const mismatch = items.length && subtotal !== q.total_cents - (q.tax_cents || 0);
  const totals = h('div', {class: 'totals'},
    items.length ? h('div', null, h('span', {class: 'muted', text: 'Subtotal'}), h('span', {class: 'mono', text: money(subtotal)})) : null,
    q.tax_cents ? h('div', null, h('span', {class: 'muted', text: 'Sales tax (' + (q.tax_rate_bps / 100) + '%)'}), h('span', {class: 'mono', text: money(q.tax_cents)})) : null,
    q.deposit_cents ? h('div', null, h('span', {class: 'muted', text: 'Deposit' + (q.deposit_pct_bps ? ' (' + (q.deposit_pct_bps / 100) + '%)' : '')}), h('span', {class: 'mono', text: money(q.deposit_cents)})) : null,
    h('div', {class: 'grand'}, h('span', {text: 'Quote total'}), h('span', {class: 'mono', text: money(q.total_cents)})),
    mismatch && editable ? btn('Update total to ' + money(subtotal), () => act(async () => { await api('workflows/quote-recalculate', 'POST', {id: q.id}); toast('Quote total updated'); route(); }), 'sm gold') : null);
  const main = h('div', {class: 'stack'}, h('div', {class: 'card'}, h('div', {class: 'card-head'}, h('h3', {text: 'Line items'}), editable ? h('div', {class: 'actions'}, window.JFCatalog && !(ME?.featuresOff || []).includes('catalog') ? btn('From catalog', () => window.JFCatalog.addFromCatalog('quote', q.id), 'sm', 'tag') : null, btn('Add line item', () => lineItemForm(q, null, items.length), 'sm', 'plus')) : null), table, totals));
  const margin = q.total_cents ? Math.round((q.total_cents - q.estimated_cost_cents) / q.total_cents * 100) : 0;
  const side = h('div', {class: 'stack'},
    card('Quote details', h('div', {class: 'card-body'}, props([['Client', clientLink(q.customer_id, q.customer_name)], ['Property', q.property_address || '—'], ['Created', fmtDate(q.created_at)]]))),
    card('Profitability', h('div', {class: 'card-body'}, props([['Estimated cost', money(q.estimated_cost_cents)], ['Estimated profit', h('strong', {class: 'mono ' + (q.total_cents >= q.estimated_cost_cents ? 'profit-pos' : 'profit-neg'), text: money(q.total_cents - q.estimated_cost_cents) + (q.total_cents ? ' · ' + margin + '%' : '')})]]), h('a', {class: 'btn sm', href: '#/estimator', text: 'Open job costing calculator'}))));
  side.lastChild.querySelector('.btn').style.marginTop = '14px';
  if (window.JFCatalog) { const row = await window.JFCatalog.quoteCostRow(q).catch(() => null); if (row) side.lastChild.querySelector('.card-body').append(row); await window.JFCatalog.fieldsCard('quote', q.id, side); }
  if (window.JFJunk) await window.JFJunk.quoteCard(q, side).catch(e => console.error(e));
  root.append(h('div', {class: 'grid detail'}, main, side));
  if (q.request_id) await requestOnQuote(q, items, main, editable);
  if (q.status === 'approved') {
    const draftInv = jobInvoices.find(i => i.status === 'draft' && i.kind !== 'progress');
    main.prepend(editable
      ? h('div', {class: 'note'}, h('span', {text: 'This quote is approved, and you can still change it. ' + (jobs.length ? (draftInv ? 'The job’s value and its draft invoice update' : 'The job’s value updates') + ' automatically. ' : '') + 'Nothing is sent to the client.'}), jobs.length ? h('a', {href: '#/jobs/' + enc(jobs[0].id), text: ' View job'}) : null)
      : h('div', {class: 'note', text: 'This job has been billed, so the quote is locked. Change the invoice instead.'}));
  }
  if (q.changes_requested && q.status === 'sent') main.prepend(h('div', {class: 'note warn', text: 'The client asked for changes: “' + (q.client_note || '') + '”. Click Revise, update the quote, then send the new version.'}));
  else if (q.status === 'declined' && q.client_note) main.prepend(h('div', {class: 'note', text: 'Client’s reason for declining: “' + q.client_note + '”'}));
  if (q.message) side.prepend(card('Message to client', h('div', {class: 'card-body'}, h('p', {class: 'request-text', text: q.message}))));
  const extra = [['Version', String(q.version || 1)], q.sent_at ? ['Sent', fmtDateTime(q.sent_at)] : null, q.viewed_at ? ['First viewed', fmtDateTime(q.viewed_at)] : q.sent_at ? ['Viewed', 'Not yet'] : null, q.valid_until && q.status === 'sent' ? ['Valid until', fmtDate(q.valid_until)] : null, q.deposit_cents ? ['Deposit required', money(q.deposit_cents)] : null];
  side.querySelector('.props')?.append(...props(extra).children);
  const a = await api('quotes/' + enc(q.id) + '/activity');
  if (a.depositPaidCents) side.querySelector('.props')?.append(...props([['Deposit paid', h('strong', {class: 'mono profit-pos', text: money(a.depositPaidCents)})]]).children);
  const sig = a.signatures[0];
  if (sig) side.append(card('Electronic signature', h('div', {class: 'card-body'}, props([['Signed by', sig.signer_name], ['When', fmtDateTime(sig.signed_at)], ['Total approved', money(sig.total_cents)], ['Version', String(sig.version)], ['IP address', sig.ip || '—'], ['Device', (sig.user_agent || '—').slice(0, 80)], ['Fingerprint', h('code', {class: 'cell-sub', text: sig.document_hash.slice(0, 16) + '…'})]]))));
  const LABEL = {edited: 'Edited after approval', sent: 'Sent', viewed: 'Viewed by client', approved: 'Approved by client', declined: 'Declined by client', changes_requested: 'Client asked for changes', revised: 'Revised', deposit_paid: 'Deposit paid', job_created: 'Job created'};
  if (a.events.length) side.append(card('History', h('ul', {class: 'list-plain timeline'}, ...a.events.map(e => h('li', null, two(LABEL[e.kind] || e.kind, [e.detail, e.actor === 'customer' ? 'by client' : e.user_name || e.username ? 'by ' + (e.user_name || e.username) : ''].filter(Boolean).join(' · ')), h('span', {class: 'cell-sub', text: fmtDateTime(e.created_at)}))))));
  if (a.revisions.length) side.append(card('Earlier versions', h('ul', {class: 'list-plain'}, ...a.revisions.map(r => h('li', null, two('Version ' + r.version + ' · ' + money(r.snapshot.total_cents), r.snapshot.items.map(i => i.description).join(', ').slice(0, 120) || 'Single total'), h('span', {class: 'cell-sub', text: fmtDate(r.created_at)}))))));
}
// A quote made from a request shows what the client asked for and the photos from their email or the website form.
// On a draft, the request text can be added as a line item (a quote made from a request with no lines gets a prompt).
async function requestOnQuote(q, items, main, draft) {
  const r = await api('requests/' + enc(q.request_id)).catch(() => null);
  if (!r) return;
  const saved = await api('requests/' + enc(r.id) + '/photos').catch(() => []);
  let links = []; try { links = saved.length ? [] : JSON.parse(r.photos || '[]'); } catch {}
  const already = items.some(i => i.description.trim() === r.description.trim());
  const addLine = () => act(async () => {
    await api('quote_line_items', 'POST', {quote_id: q.id, description: r.description.slice(0, 4000), quantity: 1, unit_price_cents: 0, position: items.length, optional: false, selected: true});
    await api('workflows/quote-recalculate', 'POST', {id: q.id});
    toast('Request added as a line item — add the price'); route();
  });
  const body = h('div', {class: 'card-body'}, h('p', {class: 'request-text', text: r.description}));
  if (saved.length) body.append(photoGrid(saved, 'from the customer'));
  else if (links.length) body.append(h('div', {class: 'photo-links'}, h('div', {class: 'cell-sub', text: links.length + ' photo' + (links.length > 1 ? 's' : '') + ' from the customer'}), ...links.map((u, i) => h('a', {class: 'btn sm', href: u, target: '_blank', rel: 'noopener noreferrer'}, icon('right'), h('span', {text: 'Photo ' + (i + 1)})))));
  if (r.email_link) body.append(h('p', null, h('a', {class: 'btn sm ghost', href: r.email_link, target: '_blank', rel: 'noopener noreferrer'}, icon('right'), h('span', {text: 'Open the original email in Gmail'}))));
  main.append(card('From the request', body, h('a', {class: 'btn sm ghost', href: '#/requests/' + enc(r.id), text: 'View request'}), draft && !already ? btn('Add as line item', addLine, 'sm', 'plus') : null));
  if (draft && !items.length) main.prepend(h('div', {class: 'note'}, h('span', {text: 'This quote was made from a request and has no line items yet. '}), h('button', {class: 'btn sm', type: 'button', text: 'Add “' + (r.description.length > 60 ? r.description.slice(0, 60) + '…' : r.description) + '” as a line item', onclick: addLine})));
}
// One Delete button for every record type: confirm, call the server (which refuses records worth keeping and
// explains why), then go somewhere sensible. Hidden from crew accounts.
const canDelete = () => ME?.role === 'owner' || ME?.access !== 'crew';
// blocked: a reason it can't be deleted; the button still shows and explains instead of silently disappearing.
function deleteButton(label, question, path, after, cls = 'ghost danger', blocked = null) {
  return canDelete() ? btn(label, () => { if (blocked) { alert(blocked); return; } if (!confirm(question)) return; act(async () => { const r = await api(path + '/delete', 'POST', {}); after(r); }); }, cls, 'trash') : null;
}
function sendQuoteDrawer(q, kind = 'quote') {
  const inv = kind === 'invoice';
  openDrawer((q.status === 'draft' ? 'Send' : 'Resend') + ' ' + kind + ' #' + docNo(q), async body => {
    const [opts, c] = await Promise.all([api('hub/delivery-options'), api('customers/' + enc(q.customer_id))]);
    const sms = h('input', {type: 'checkbox', checked: opts.sms.ready && !!c.phone, disabled: !opts.sms.ready || !c.phone});
    const mail = h('input', {type: 'checkbox', checked: opts.email.ready && !!c.email, disabled: !opts.email.ready || !c.email});
    const msg = h('textarea', {maxLength: 1000, value: q.message || '', placeholder: 'Optional note, e.g. “Thanks for having us out today!”'});
    const why = (ready, reason, has, what) => !has ? 'No ' + what + ' on file for this client.' : ready ? null : reason;
    body.append(h('p', {class: 'muted', text: inv ? 'The client gets a secure link to their client hub (with your branding) where they can see the invoice and pay by card' + (q.due_date ? '.' : '. The due date is set from your payment terms (Settings → Company).') + ' You’ll get a notification when they view or pay it.' : 'The client gets a secure link to their client hub (with your branding). They can choose add-ons, sign to approve' + (q.deposit_cents ? ', pay the ' + money(q.deposit_cents) + ' deposit' : '') + ' or ask for changes. You’ll get a notification when they respond.'}),
      h('label', {class: 'field check'}, sms, h('span', {text: 'Text it to ' + (c.phone || 'the client')})), why(opts.sms.ready, opts.sms.reason, !!c.phone, 'mobile number') ? h('div', {class: 'hint', text: why(opts.sms.ready, opts.sms.reason, !!c.phone, 'mobile number')}) : '',
      h('label', {class: 'field check'}, mail, h('span', {text: 'Email it to ' + (c.email || 'the client') + (opts.email.from ? ' from ' + opts.email.from : '')})), why(opts.email.ready, opts.email.reason, !!c.email, 'email address') ? h('div', {class: 'hint', text: why(opts.email.ready, opts.email.reason, !!c.email, 'email address')}) : '',
      field('Message (optional)', msg),
      h('div', {class: 'note', text: 'Leave both boxes unticked to just get the link and send it yourself (for example from your own phone).'}));
    return async () => {
      const r = await api((inv ? 'invoices/' : 'quotes/') + enc(q.id) + '/send', 'POST', {sms: sms.checked, email: mail.checked, message: msg.value.trim() || null});
      const failed = Object.entries(r.results).filter(([, v]) => !v.ok);
      const okCh = Object.entries(r.results).filter(([, v]) => v.ok).map(([k]) => k === 'sms' ? 'text' : 'email');
      setTimeout(() => showLinkDrawer(inv ? 'Invoice link' : 'Quote link', r.url, okCh.length ? 'Sent by ' + okCh.join(' and ') + '.' : (inv ? 'Invoice' : 'Quote') + ' marked as sent. Copy this link and send it to the client.', failed.map(([k, v]) => (k === 'sms' ? 'Text' : 'Email') + ' not sent: ' + v.reason)));
    };
  }, 'Send');
}
function showLinkDrawer(title, url, intro, warnings = []) {
  openDrawer(title, body => {
    body.append(h('p', {text: intro}), ...warnings.map(w => h('div', {class: 'note warn', text: w})), copyRow(url), h('p', {class: 'cell-sub', text: 'The link is private to this client and expires in 90 days. You can cancel all of a client’s links from their page.'}));
    return async () => { route(); };
  }, 'Done');
}
function lineItemForm(q, it, count) {
  openDrawer(it ? 'Edit line item' : 'Add line item', body => {
    const desc = h('textarea', {required: true, value: it?.description || '', placeholder: 'e.g. Full truck load (approx. 15 cu yd)', maxLength: 4000});
    const qty = h('input', {type: 'number', min: '0.01', step: 'any', required: true, value: it?.quantity ?? 1});
    const price = h('input', {type: 'number', min: '0', step: '0.01', required: true, value: it ? (it.unit_price_cents / 100).toFixed(2) : ''}); h('div', {class: 'money-input'}, price);
    const opt = h('input', {type: 'checkbox', checked: !!it?.optional});
    const optWrap = h('label', {class: 'field check'}, opt, h('span', {text: 'Optional add-on (client can include or remove)'}));
    const tax = h('input', {type: 'checkbox', checked: it ? !!it.taxable : true});
    body.append(field('Description', desc), h('div', {class: 'row2'}, field('Quantity', qty), field('Unit price', price)), optWrap, ME?.taxOn ? h('label', {class: 'field check'}, tax, h('span', {text: 'Taxable'})) : '');
    return async () => {
      const data = {description: desc.value.trim(), quantity: Number(qty.value), unit_price_cents: Math.round(Number(price.value) * 100), optional: opt.checked, ...(ME?.taxOn ? {taxable: tax.checked} : {})};
      if (it) await api('quote_line_items/' + enc(it.id), 'PATCH', data);
      else await api('quote_line_items', 'POST', {...data, quote_id: q.id, position: count, selected: !opt.checked});
      await api('workflows/quote-recalculate', 'POST', {id: q.id});
      toast(it ? 'Line item updated' : 'Line item added'); route();
    };
  }, it ? 'Save' : 'Add item');
}
// A quote that isn't approved yet (e.g. the client said yes in person or by phone) is marked approved first.
function convertQuote(q, items = []) {
  const approved = q.status === 'approved';
  openDrawer('Convert quote to job', body => {
    body.append(h('p', {class: 'muted', text: 'Creates an unscheduled job for ' + (q.customer_name || 'this client') + ', linked to this quote. The client, property, line items and price (' + money(q.total_cents) + ') are copied automatically.'}));
    if (!approved) body.append(h('div', {class: 'note', text: 'This quote is still ' + (q.status === 'draft' ? 'a draft' : 'waiting for the client’s answer') + '. Converting it records that the client approved it (in person or by phone)' + (q.status === 'draft' ? ', and it can no longer be edited' : '') + '.'}));
    if (!items.length && !q.total_cents) body.append(h('div', {class: 'note warn', text: 'The quote total is $0.00. Add line items first if the job should have a price.'}));
    return async () => {
      if (!approved) await api('quotes/' + enc(q.id), 'PATCH', {status: 'approved'});
      const r = await api('workflows/quote-to-job', 'POST', {id: q.id});
      toast(approved ? 'Job created' : 'Quote approved and job created'); go('jobs/' + enc(r.id));
    };
  }, approved ? 'Create job' : 'Approve & create job');
}

// Request → client (and draft quote) in one step. Contact details and the town come from the request; the
// request text becomes the quote's first line item so it's ready to price. A quote also turns a lead into a client.
// Each step is remembered, so trying again after an error doesn't make a second site or quote.
const splitItems = text => String(text || '').split(/\s*(?:[\n;]|,)\s*/).reduce((out, part) => {
  let t = part.replace(/\.$/, '').trim(); if (!t) return out;
  const joined = /^(and|with|plus|&)\s+/i.exec(t);
  const counted = /^(and\s+|&\s+)?(an?|one|two|three|four|five|six|seven|eight|nine|ten|\d+)\b/i.test(t);
  // "…bed, and mattress" stays one item; "…, and one desk" is a new one.
  if (joined && out.length && !counted) { out[out.length - 1] += ' ' + t; return out; }
  if (joined) t = t.slice(joined[0].length);
  if (t) out.push(t[0].toUpperCase() + t.slice(1));
  return out;
}, []);
function requestToClient(r, c) {
  const done = {};
  openDrawer(c.lead ? 'Convert to client' : 'Convert to quote', async body => {
    const sites = await api('properties?' + qs({customer_id: r.customer_id, limit: 100})).catch(() => []);
    // Client details, filled in from the request.
    const name = h('input', {required: true, maxLength: 200, value: c.name || r.customer_name || ''});
    const phone = h('input', {type: 'tel', maxLength: 40, value: c.phone || ''});
    const email = h('input', {type: 'email', maxLength: 200, value: c.email || ''});
    // Service address: pick a saved site, or enter a new one (the town from the website form is filled in).
    const site = addressParts({city: r.location || ''}, 'Service address');
    const siteSel = sites.length ? select([...sites.map(p => [p.id, p.address]), ['__new', 'Add a new address…']], sites.length === 1 ? sites[0].id : '', 'No service address') : null;
    const siteWrap = h('div', {hidden: !!siteSel}, site.node);
    siteSel?.addEventListener('change', () => { siteWrap.hidden = siteSel.value !== '__new'; });
    // Draft quote, filled in from what they need.
    const makeQuote = h('input', {type: 'checkbox', checked: true});
    const rows = h('div', {class: 'line-rows'});
    const addRow = (desc = '', qty = 1, price = '') => {
      const d = h('textarea', {rows: 2, maxLength: 4000, value: desc, placeholder: 'Product / service', 'aria-label': 'Description'});
      const q = h('input', {type: 'number', min: '0.01', step: 'any', value: qty, 'aria-label': 'Quantity'});
      const p = h('input', {type: 'number', min: '0', step: '0.01', inputMode: 'decimal', value: price, placeholder: '0.00', 'aria-label': 'Unit price'});
      const row = h('div', {class: 'line-row'}, d, h('div', {class: 'line-row-nums'}, field('Qty', q), field('Unit price', p), h('button', {class: 'icon-btn', type: 'button', 'aria-label': 'Remove line', onclick: () => row.remove()}, icon('x'))));
      row.collect = () => ({description: d.value.trim(), quantity: Number(q.value) || 1, unit_price_cents: Math.round((Number(p.value) || 0) * 100)});
      rows.append(row);
    };
    addRow(r.description);
    const items = splitItems(r.description);
    const quoteBox = h('div', {class: 'subform'}, h('div', {class: 'subform-title', text: 'Draft quote'}),
      h('p', {class: 'cell-sub', text: 'Lines start from what they asked for. Add prices now or on the quote — you can still change everything before sending.'}),
      rows,
      h('div', {class: 'actions'}, btn('Add line', () => addRow(), 'sm', 'plus'),
        items.length > 1 ? btn('One line per item (' + items.length + ')', () => { rows.replaceChildren(); items.forEach(t => addRow(t)); }, 'sm ghost') : null));
    makeQuote.addEventListener('change', () => { quoteBox.hidden = !makeQuote.checked; });
    body.append(
      h('p', {class: 'muted', text: c.lead ? (c.name || 'This lead') + ' came in as a lead. Check their details, add the service address and they’ll move onto your client list.' : 'Check the details, then build the quote from this request.'}),
      h('div', {class: 'subform'}, h('div', {class: 'subform-title', text: 'Client'}), field('Client name', name), h('div', {class: 'row2'}, field('Phone (optional)', phone), field('Email (optional)', email))),
      h('div', {class: 'subform'}, siteSel ? field('Service address', siteSel) : null, siteWrap),
      h('label', {class: 'field check'}, makeQuote, h('span', {text: 'Also create a draft quote from this request'})),
      quoteBox);
    return async () => {
      if (!name.value.trim()) throw new Error('Enter the client’s name');
      const newSite = !siteSel || siteSel.value === '__new';
      // The town alone isn't an address: with no street, skip the site (it can be added later).
      const parts = newSite && site.inp.street.value.trim() ? site.collect() : null;
      if (siteSel?.value === '__new' && !parts) throw new Error('Enter the street address, or choose “No service address”');
      const lines = makeQuote.checked ? [...rows.children].map(x => x.collect()).filter(x => x.description) : [];
      if (makeQuote.checked && !lines.length) throw new Error('Add at least one line to the quote, or untick “Also create a draft quote”');
      // 1. Client details; no longer a lead.
      const patchC = {};
      for (const [k, el] of [['name', name], ['phone', phone], ['email', email]]) { const v = el.value.trim() || null; if (v !== (c[k] || null)) patchC[k] = v; }
      if (c.lead) patchC.lead = false;
      if (Object.keys(patchC).length && !done.client) { await api('customers/' + enc(c.id || r.customer_id), 'PATCH', patchC); done.client = true; }
      // 2. Service address.
      if (parts && !done.propertyId) done.propertyId = (await api('properties', 'POST', {customer_id: r.customer_id, ...Object.fromEntries(PARTS.map(k => [k, parts[k] || null]))})).id;
      const propertyId = newSite ? done.propertyId || null : siteSel.value || null;
      // 3. Draft quote with the request's lines, totalled.
      if (makeQuote.checked) {
        if (!done.quoteId) done.quoteId = (await api('quotes', 'POST', {customer_id: r.customer_id, request_id: r.id, property_id: propertyId, total_cents: 0})).id;
        done.lines = done.lines || 0;
        for (; done.lines < lines.length; done.lines++) await api('quote_line_items', 'POST', {...lines[done.lines], quote_id: done.quoteId, position: done.lines, optional: false, selected: true});
        await api('workflows/quote-recalculate', 'POST', {id: done.quoteId});
        if (r.status !== 'quoted') await api('requests/' + enc(r.id), 'PATCH', {status: 'quoted'});
      }
      toast(makeQuote.checked ? (c.lead ? 'Converted to client — draft quote ready' : 'Draft quote created') : 'Converted to client');
      go(makeQuote.checked ? 'quotes/' + enc(done.quoteId) : 'clients/' + enc(r.customer_id));
    };
  }, c.lead ? 'Convert to client' : 'Create quote');
}

PAGES.jobs = async (root, id, params) => {
  if (id) return jobDetail(root, id);
  await listPage(root, params, {table: 'jobs', path: 'jobs', title: 'Jobs', newLabel: 'New job', tabs: ['unscheduled', 'scheduled', 'in_progress', 'completed'],
    extra: () => (canDelete() ? btn('Import', importJobs, '', 'upload') : null),
    emptyTitle: 'No jobs yet', emptyText: 'Convert an approved quote or create a job directly.', href: r => '#/jobs/' + enc(r.id),
    cols: [{label: 'Job', render: r => two(r.customer_name || r.title, r.title && r.title !== r.customer_name ? r.title : '#' + shortId(r.id))}, {label: 'Address', render: r => r.property_address || '—'}, {label: 'Schedule', hideSm: true, render: r => jobWhen(r)}, {label: 'Crew', hideSm: true, render: r => r.crew_names || '—'}, {label: 'Status', render: r => badge('jobs', r.status)}, {label: 'Value', num: true, render: r => r.quote_total_cents != null ? money(r.quote_total_cents) : r.price_cents != null ? money(r.price_cents) : '—'}]});
};
// How a job is named everywhere: the client's name, plus the job's own description only when it has one.
const jobLabel = j => j.customer_name ? j.customer_name + (j.title && j.title !== j.customer_name ? ' — ' + j.title : '') : j.title || 'Job';
// The price on a job without a quote (before tax). Changing it doesn't change an invoice already made.
function priceForm(j) {
  openDrawer('Price for this job', body => {
    const c = h('input', {type: 'number', min: '0', step: '0.01', inputMode: 'decimal', required: true, value: j.price_cents != null ? (j.price_cents / 100).toFixed(2) : '', autofocus: true});
    h('div', {class: 'money-input'}, c);
    body.append(field('Price (before tax)', c, 'What you’ll charge the client. The invoice for this job uses this amount' + (ME?.taxOn ? ', with sales tax added.' : '.')));
    return async () => { const n = Math.round(Number(c.value) * 100); if (!Number.isFinite(n) || n < 0) throw new Error('Enter a price'); const r = await api('jobs/' + enc(j.id), 'PATCH', {price_cents: n});
      toast(r.invoiceUpdated?.length ? 'Price saved — invoice updated to ' + money(r.invoiceUpdated[0].total_cents) : r.invoiceLocked?.length ? 'Price saved. The invoice was already sent, so change it on the invoice.' : r.invoiceManual?.length ? 'Price saved. The invoice has its own line items, so change it on the invoice.' : 'Price saved');
      route(); };
  }, 'Save price');
}
async function jobDetail(root, id) {
  const [j, expenses, invoices, income, moreVisits] = await Promise.all([api('jobs/' + enc(id)), api('expenses?' + qs({job_id: id, limit: 100})), api('invoices?' + qs({job_id: id, limit: 5})), api('job_income?' + qs({job_id: id, limit: 100})).catch(() => []), api('jobs/' + enc(id) + '/visits').catch(() => [])]);
  const actions = [btn('Edit', () => recordForm('jobs', j), '', 'edit')];
  if (j.status === 'unscheduled') actions.push(btn('Schedule', () => recordForm('jobs', j), 'primary', 'calendar'));
  if (j.status === 'scheduled') actions.push(btn('Start job', () => act(() => patch('jobs', j.id, {status: 'in_progress'}, 'Job started')), 'primary'));
  if (['scheduled', 'in_progress'].includes(j.status)) actions.push(btn('Mark complete', () => act(() => patch('jobs', j.id, {status: 'completed'}, 'Job completed')), j.status === 'in_progress' ? 'primary' : '', 'check'));
  if (j.status === 'completed' && !invoices.length) actions.push(btn('Create invoice', () => act(async () => { const r = await api('workflows/job-to-invoice', 'POST', {id: j.id}); toast('Draft invoice created'); go('invoices/' + enc(r.id)); }), 'gold', 'invoice'));
  if (invoices.length) actions.push(h('a', {class: 'btn', href: '#/invoices/' + enc(invoices[0].id)}, icon('invoice'), h('span', {text: 'View invoice'})));
  if (window.JFComms) { const omw = window.JFComms.onMyWayButton(j); if (omw) actions.push(omw); }
  actions.push(deleteButton('Delete', 'Delete this job for ' + (j.customer_name || 'this client') + '? Its costs, photos, checklists and crew assignments are removed' + (j.quote_id ? ', and its quote can be converted again' : '') + '. This can’t be undone.', 'jobs/' + enc(j.id), () => { toast('Job deleted'); go(j.quote_id ? 'quotes/' + enc(j.quote_id) : 'jobs'); }, 'ghost danger', invoices.length ? 'This job has an invoice, so it’s kept for your records. To take it off the schedule, use Edit and set the status to Cancelled. (If the invoice is still a draft, delete the invoice first, then the job.)' : null));
  root.append(crumb('#/jobs', 'Jobs'));
  root.append(h('div', {class: 'detail-head'}, h('div', null, h('h1', {text: j.customer_name || j.title}), h('div', {class: 'detail-title'}, h('div', {class: 'meta'}, badge('jobs', j.status), h('span', {text: 'Job #' + shortId(j.id) + (j.title && j.title !== j.customer_name ? ' · ' + j.title : '') + ' · '}), clientLink(j.customer_id, 'Client record')))), h('div', {class: 'actions'}, ...actions)));
  const cost = expenses.reduce((n, e) => n + e.amount_cents, 0), revenue = j.quote_id ? j.quote_total_cents || 0 : j.price_cents || 0;
  const expList = expenses.length ? h('div', {class: 'table-wrap'}, h('table', null, h('thead', null, h('tr', null, h('th', {text: 'Category'}), h('th', {class: 'num hide-sm', text: 'Weight'}), h('th', {class: 'num', text: 'Amount'}), h('th', {class: 'num', text: ''}))),
    h('tbody', null, ...expenses.map(e => h('tr', null, h('td', null, two(e.category, (e.source === 'mileage' ? 'From Mileage · ' : e.source === 'labor' ? 'From Time on this job · ' : '') + fmtDate(e.created_at) + (e.weight_lb != null ? ' · ' + e.weight_lb.toLocaleString() + ' lb' : ''))), h('td', {class: 'num hide-sm', text: e.weight_lb != null ? e.weight_lb.toLocaleString() + ' lb' : '—'}), h('td', {class: 'num', text: money(e.amount_cents)}), h('td', {class: 'num'}, btn(e.source ? 'Update' : 'Edit', () => e.source === 'mileage' ? goToCard('mileage-card') : e.source === 'labor' ? goToCard('time-card') : costForm(j, e), 'sm ghost'), canDelete() ? btn('Remove', () => { if (!confirm('Remove this ' + e.category.toLowerCase() + ' cost (' + money(e.amount_cents) + ')?')) return; act(async () => { await api('expenses/' + enc(e.id) + '/delete', 'POST', {}); toast('Cost removed'); route(); }); }, 'sm ghost danger') : null))))))
    : emptyState('No costs recorded', 'Add dump costs, mileage, labor and other costs to see actual profit on this job.');
  // Four kinds of job cost: dump costs (up to 5), mileage (from the Mileage section), labor (from timesheets), other.
  const dumps = expenses.filter(e => !e.source && /dump|dispos/i.test(e.category)).length;
  const addCost = dropdown('Add cost', [
    [dumps >= 5 ? 'Dump cost (5 of 5 added)' : 'Dump cost' + (dumps ? ' (' + dumps + ' of 5)' : ''), () => dumps >= 5 ? toast('A job can have up to 5 dump costs. Change an existing one instead.', true) : costForm(j, null, 'dump', 5 - dumps)],
    ['Mileage', () => goToCard('mileage-card')],
    ['Labor', () => goToCard('time-card')],
    ['Other', () => costForm(j, null, 'other')]]);
  const main = h('div', {class: 'stack'},
    card(moreVisits.length ? 'Visits' : 'Visit', h('div', {class: 'card-body'}, props([...(moreVisits.length ? [['Visit 1', jobWhen(j)], ...moreVisits.map((v, i) => ['Visit ' + (i + 2), jobWhen({scheduled_start: v.starts_at, scheduled_end: v.ends_at, all_day: v.all_day})])] : [['When', jobWhen(j)]]), ['Service location', j.property_address || '—'], ...(j.gcal_error ? [['Google Calendar', h('span', {class: 'profit-neg', text: 'Not synced: ' + j.gcal_error})]] : j.gcal_event ? [['Google Calendar', 'On your calendar']] : [])]))),
    card('Job costs', expList, addCost),
    // Scrap/recycling money from this job: revenue, but never on the client's invoice.
    card('Scrap income', income.length ? h('div', {class: 'table-wrap'}, h('table', null, h('thead', null, h('tr', null, h('th', {text: 'Note'}), h('th', {class: 'num', text: 'Amount'}), h('th', {class: 'num', text: ''}))),
      h('tbody', null, ...income.map(x => h('tr', null, h('td', null, two(x.note || 'Scrap & recycling', fmtDate(x.created_at))), h('td', {class: 'num', text: money(x.amount_cents)}),
        h('td', {class: 'num'}, btn('Edit', () => recordForm('job_income', x), 'sm ghost'), canDelete() ? btn('Remove', () => { if (!confirm('Remove this scrap income (' + money(x.amount_cents) + ')?')) return; act(async () => { await api('job_income/' + enc(x.id) + '/delete', 'POST', {}); toast('Scrap income removed'); route(); }); }, 'sm ghost danger') : null))))))
      : emptyState('No scrap income', 'Record money from scrap metal or recycling sold from this job. It counts toward revenue but isn’t charged to the client.'),
      btn('Add scrap income', () => recordForm('job_income', null, {job_id: j.id}), 'sm', 'plus')));
  if (canDelete()) { const mc = await mileageCard(j).catch(e => { console.error(e); return null; }); if (mc) main.append(mc); }
  const scrap = income.reduce((n, x) => n + x.amount_cents, 0), profit = revenue + scrap - cost;
  const side = h('div', {class: 'stack'},
    card('Profitability', h('div', {class: 'card-body'}, props([j.quote_id ? ['Job value (quote)', h('a', {href: '#/quotes/' + enc(j.quote_id), text: money(revenue)})] : ['Price', h('span', null, h('strong', {class: 'mono', text: j.price_cents != null ? money(j.price_cents) : 'Not set'}), ' ', btn(j.price_cents != null ? 'Change' : 'Set price', () => priceForm(j), 'sm ghost'))], ...(scrap ? [['Scrap income', money(scrap)]] : []), ['Actual costs', money(cost)], ['Profit', h('strong', {class: 'mono ' + (profit >= 0 ? 'profit-pos' : 'profit-neg'), text: money(profit) + (revenue + scrap ? ' · ' + Math.round(profit / (revenue + scrap) * 100) + '%' : '')})]]))),
    card('Client', h('div', {class: 'card-body'}, props([['Client', clientLink(j.customer_id, j.customer_name)]]))));
  root.append(h('div', {class: 'grid detail'}, main, side));
  if (window.JFTeam) await window.JFTeam.jobCards(j, main, side).catch(e => console.error(e));
  if (window.JFSchedule) await window.JFSchedule.seriesCard(j, side).catch(e => console.error(e));
  if (window.JFForms) await window.JFForms.jobCards(j, main, side).catch(e => console.error(e));
  if (window.JFJunk) await window.JFJunk.jobCards(j, main, side).catch(e => console.error(e));
  if (window.JFBilling) await window.JFBilling.jobCards(j, main, side).catch(e => console.error(e));
  if (window.JFDispatch) await window.JFDispatch.jobCards(j, main, side).catch(e => console.error(e));
  if (window.JFRecords) await window.JFRecords.jobCards(j, main, side).catch(e => console.error(e));
  if (window.JFCatalog) await window.JFCatalog.fieldsCard('job', j.id, side).catch(e => console.error(e));
}

PAGES.invoices = async (root, id, params) => {
  if (id) return invoiceDetail(root, id);
  await listPage(root, params, {table: 'invoices', path: 'invoices', title: 'Invoices', newLabel: 'New invoice', tabs: ['draft', 'sent', 'partial', 'paid'], extra: () => btn('Invoice completed jobs', batchInvoiceDrawer, '', 'invoice'),
    emptyTitle: 'No invoices yet', emptyText: 'Create invoices from completed jobs.', href: r => '#/invoices/' + enc(r.id),
    cols: [{label: 'Client', render: r => h('div', {class: 'person'}, initials(r.customer_name), two(r.customer_name, 'Invoice #' + docNo(r)))}, {label: 'Job', hideSm: true, render: r => r.job_title}, {label: 'Status', render: r => r.due_date && ['sent', 'partial'].includes(r.status) && r.due_date < localYmd(new Date()) ? h('span', {class: 'badge b-red', text: 'Overdue'}) : badge('invoices', r.status)}, {label: 'Total', num: true, render: r => money(r.total_cents)}, {label: 'Balance', num: true, render: r => ['void', 'draft'].includes(r.status) ? '—' : money(r.total_cents - r.paid_cents)}]});
  if (params.get('view') === 'uninvoiced') setTimeout(batchInvoiceDrawer, 0);
};
async function invoiceDetail(root, id) {
  const [inv, payments, ints] = await Promise.all([api('invoices/' + enc(id)), api('payments?' + qs({invoice_id: id, limit: 100})), api('integrations').catch(() => null)]);
  const stripeOn = !!ints?.stripe?.connected, qbOn = !!ints?.quickbooks?.connected;
  const balance = inv.total_cents - inv.paid_cents, locked = ['partial', 'paid'].includes(inv.status);
  const actions = [];
  if (!locked && inv.status !== 'void') actions.push(btn('Edit', () => recordForm('invoices', inv), '', 'edit'));
  if (inv.status === 'draft') actions.push(btn('Send to client', () => sendQuoteDrawer(inv, 'invoice'), 'primary', 'send'), dropdown('More', [['Mark as sent (I sent it myself)', () => act(() => patch('invoices', inv.id, {status: 'sent'}, 'Invoice marked as sent'))]]));
  if (['sent', 'partial'].includes(inv.status)) actions.push(btn('Resend', () => sendQuoteDrawer(inv, 'invoice'), '', 'send'));
  if (['sent', 'partial'].includes(inv.status) && stripeOn) actions.push(btn('Copy payment link', () => act(async () => { const r = await api('invoices/' + enc(inv.id) + '/pay-link', 'POST', {}); try { await navigator.clipboard.writeText(r.url); toast('Stripe payment link copied (' + money(r.amount) + ') — text or email it to the client'); } catch { prompt('Copy this payment link:', r.url); } }), '', 'card'));
  actions.push(h('a', {class: 'btn', href: '/print/invoice/' + enc(inv.id), target: '_blank', rel: 'noopener'}, icon('invoice'), h('span', {text: 'Print / PDF'})));
  if (['sent', 'partial'].includes(inv.status)) actions.push(btn('Record payment', () => paymentForm(inv), 'gold', 'card'));
  // Shown on every invoice; paid or QuickBooks invoices explain why they're kept instead of hiding the button.
  const keepReason = ['partial', 'paid'].includes(inv.status) ? 'A payment is recorded on this invoice, so it’s kept for your records. Refund the payment first if it was a mistake, or void the invoice.'
    : inv.qb_id ? 'This invoice is already in QuickBooks. Void it instead, so QuickBooks stays in step.' : null;
  actions.push(deleteButton('Delete', 'Delete invoice #' + docNo(inv) + (inv.status === 'sent' ? '? It was already sent: the client’s link stops working' + (inv.stripe_link_id ? ' and its payment link is switched off' : '') + '.' : '?') + ' The job can be invoiced again. This can’t be undone.', 'invoices/' + enc(inv.id), r => { toast('Invoice #' + docNo(inv) + ' deleted'); go(r.jobId ? 'jobs/' + enc(r.jobId) : 'invoices'); }, 'ghost danger', keepReason));
  if (['draft', 'sent'].includes(inv.status)) actions.push(btn('Void', () => { if (confirm('Void this invoice? This cannot be undone from the app.')) act(() => patch('invoices', inv.id, {status: 'void'}, 'Invoice voided')); }, 'danger'));
  root.append(crumb('#/invoices', 'Invoices'));
  root.append(h('div', {class: 'detail-head'}, h('div', null, h('h1', {text: 'Invoice #' + docNo(inv)}), h('div', {class: 'detail-title'}, h('div', {class: 'meta'}, badge('invoices', inv.status), h('span', {text: 'for '}), clientLink(inv.customer_id, inv.customer_name)))), h('div', {class: 'actions'}, ...actions)));
  const pct = inv.total_cents ? Math.min(100, Math.round(inv.paid_cents / inv.total_cents * 100)) : 0;
  const bar = h('div', {class: 'progress'}, h('span')); bar.firstChild.style.width = pct + '%';
  const payList = payments.length ? h('ul', {class: 'list-plain'}, ...payments.map(p => h('li', null, two(money(p.amount_cents) + ' · ' + p.provider[0].toUpperCase() + p.provider.slice(1) + (p.tip_cents ? ' + ' + money(p.tip_cents) + ' tip' : ''), [fmtDate(p.created_at), p.reference ? 'Ref ' + p.reference : ''].filter(Boolean).join(' · ')), p.refunded_cents ? h('span', {class: 'badge b-red', text: 'Refunded ' + money(p.refunded_cents)}) : h('span', {class: 'badge b-green', text: 'Received'}))))
    : emptyState('No payments yet', inv.status === 'draft' ? 'Mark the invoice as sent to start collecting.' : 'Record cash or check payments as they come in.');
  const main = h('div', {class: 'stack'},
    await invoiceLines(inv),
    h('div', {class: 'card'}, h('div', {class: 'card-head'}, h('h3', {text: 'Summary'})), h('div', {class: 'card-body'}, props([['Job', h('a', {href: '#/jobs/' + enc(inv.job_id), text: inv.job_title || 'View job'})], ['Issued', fmtDate(inv.created_at)], inv.sent_at ? ['Sent', fmtDateTime(inv.sent_at)] : null, inv.viewed_at ? ['Viewed by client', fmtDateTime(inv.viewed_at)] : inv.sent_at ? ['Viewed by client', 'Not yet'] : null, inv.due_date ? ['Due', h('span', {class: balance > 0 && inv.due_date < localYmd(new Date()) && inv.status !== 'void' ? 'profit-neg' : '', text: fmtDay(inv.due_date) + (balance > 0 && inv.due_date < localYmd(new Date()) && inv.status !== 'void' ? ' · overdue' : '')})] : null])),
      h('div', {class: 'totals'}, ...(inv.tax_cents || inv.credit_cents ? [h('div', null, h('span', {class: 'muted', text: 'Subtotal'}), h('span', {class: 'mono', text: money(inv.total_cents - inv.tax_cents + inv.credit_cents)}))] : []), ...(inv.credit_cents ? [h('div', null, h('span', {class: 'muted', text: 'Less progress billed'}), h('span', {class: 'mono', text: '−' + money(inv.credit_cents)}))] : []), ...(inv.tax_cents ? [h('div', null, h('span', {class: 'muted', text: 'Sales tax'}), h('span', {class: 'mono', text: money(inv.tax_cents)}))] : []), h('div', null, h('span', {class: 'muted', text: 'Total'}), h('span', {class: 'mono', text: money(inv.total_cents)})), h('div', null, h('span', {class: 'muted', text: 'Payments'}), h('span', {class: 'mono', text: '−' + money(inv.paid_cents)})), h('div', {class: 'grand'}, h('span', {text: 'Balance due'}), h('span', {class: 'mono', text: money(inv.status === 'void' ? 0 : balance)})))),
    window.JFBilling ? await window.JFBilling.paymentsCard(inv, payments).catch(() => card('Payments', payList)) : card('Payments', payList));
  const side = h('div', {class: 'stack'}, card('Collection', h('div', {class: 'card-body'}, h('div', {class: 'kpi', style: null}, h('span', {text: pct + '% collected'}), h('strong', {class: 'mono', text: money(inv.paid_cents)}), h('small', {text: 'of ' + money(inv.total_cents)})), bar)),
    card('Client', h('div', {class: 'card-body'}, props([['Client', clientLink(inv.customer_id, inv.customer_name)]]))),
    card('Accounting', h('div', {class: 'card-body'}, props([['QuickBooks', !qbOn ? h('a', {href: '#/settings/integrations', text: 'Not connected'}) : inv.qb_id ? h('span', {class: 'badge b-green', text: 'Synced'}) : inv.qb_error ? h('span', {class: 'profit-neg', text: inv.qb_error}) : ['draft', 'void'].includes(inv.status) ? 'Syncs once sent' : 'Waiting for next sync'], ['Card payments', stripeOn ? 'Stripe connected' : h('a', {href: '#/settings/integrations', text: 'Connect Stripe'})]]))));
  side.querySelector('.kpi').style.padding = '0';
  if (window.JFCatalog) await window.JFCatalog.fieldsCard('invoice', inv.id, side);
  if (window.JFBilling) await window.JFBilling.invoiceSide(inv, side).catch(e => console.error(e));
  root.append(h('div', {class: 'grid detail'}, main, side));
}
async function invoiceLines(inv) {
  const items = await api('invoice_line_items?' + qs({invoice_id: inv.id, limit: 100}));
  const draft = inv.status === 'draft', lt = i => Math.round(i.quantity * i.unit_price_cents);
  const sum = items.reduce((n, i) => n + lt(i), 0);
  const tbody = h('tbody', null, ...items.map(it => h('tr', null, h('td', {class: 'cell-main', text: it.description}), h('td', {class: 'num', text: String(it.quantity)}), h('td', {class: 'num', text: money(it.unit_price_cents)}), h('td', {class: 'num', text: money(lt(it))}),
    h('td', {class: 'num'}, draft ? h('div', {class: 'actions'}, btn('Edit', () => invoiceItemForm(inv, it, items.length), 'sm ghost'), btn('Remove', () => act(async () => { await api('invoice_line_items/' + enc(it.id) + '/delete', 'POST', {}); toast('Line removed'); route(); }), 'sm ghost')) : null))));
  const table = items.length ? h('div', {class: 'table-wrap'}, h('table', null, h('thead', null, h('tr', null, h('th', {text: 'Product / service'}), h('th', {class: 'num', text: 'Qty'}), h('th', {class: 'num', text: 'Unit price'}), h('th', {class: 'num', text: 'Total'}), h('th', {class: 'num', text: ''}))), tbody))
    : emptyState('No line items', draft ? 'Add what you did: truck loads, item fees, labor.' : 'This invoice was billed as a single total.');
  const note = draft && items.length && sum !== inv.total_cents - (inv.tax_cents || 0) + (inv.credit_cents || 0) ? h('div', {class: 'totals'}, btn('Update total to ' + money(sum), () => act(async () => { await api('workflows/invoice-recalculate', 'POST', {id: inv.id}); toast('Invoice total updated'); route(); }), 'sm gold')) : null;
  return h('div', {class: 'card'}, h('div', {class: 'card-head'}, h('h3', {text: 'Line items'}), draft ? h('div', {class: 'actions'}, window.JFCatalog && !(ME?.featuresOff || []).includes('catalog') ? btn('From catalog', () => window.JFCatalog.addFromCatalog('invoice', inv.id), 'sm', 'tag') : null, btn('Add line item', () => invoiceItemForm(inv, null, items.length), 'sm', 'plus')) : null), table, note);
}
function invoiceItemForm(inv, it, count) {
  openDrawer(it ? 'Edit line item' : 'Add line item', body => {
    const desc = h('textarea', {required: true, value: it?.description || '', maxLength: 4000, placeholder: 'e.g. Full truck load'});
    const qty = h('input', {type: 'number', min: '0.01', step: 'any', required: true, value: it?.quantity ?? 1});
    const price = h('input', {type: 'number', min: '0', step: '0.01', required: true, value: it ? (it.unit_price_cents / 100).toFixed(2) : ''}); h('div', {class: 'money-input'}, price);
    const tax = h('input', {type: 'checkbox', checked: it ? !!it.taxable : true});
    body.append(field('Description', desc), h('div', {class: 'row2'}, field('Quantity', qty), field('Unit price', price)), ME?.taxOn ? h('label', {class: 'field check'}, tax, h('span', {text: 'Taxable'})) : '');
    return async () => {
      const data = {description: desc.value.trim(), quantity: Number(qty.value), unit_price_cents: Math.round(Number(price.value) * 100), ...(ME?.taxOn ? {taxable: tax.checked} : {})};
      if (it) await api('invoice_line_items/' + enc(it.id), 'PATCH', data); else await api('invoice_line_items', 'POST', {...data, invoice_id: inv.id, position: count});
      await api('workflows/invoice-recalculate', 'POST', {id: inv.id}); toast(it ? 'Line item updated' : 'Line item added'); route();
    };
  }, it ? 'Save' : 'Add item');
}
function batchInvoiceDrawer() {
  openDrawer('Invoice completed jobs', async body => {
    const [jobs, opts] = await Promise.all([api('billing/uninvoiced'), api('hub/delivery-options').catch(() => ({sms: {}, email: {}}))]);
    if (!jobs.length) { body.append(emptyState('All caught up', 'Every completed job already has an invoice.')); return async () => {}; }
    const boxes = jobs.map(j => { const c = h('input', {type: 'checkbox', value: j.id, checked: j.ready, disabled: !j.ready}); return [c, h('label', {class: 'field check batch-row'}, c, h('span', null, h('span', {class: 'cell-main', text: j.title + ' — ' + j.customer_name}), h('span', {class: 'cell-sub', text: (j.scheduled_start ? fmtDate(j.scheduled_start) + ' · ' : '') + (!j.ready ? 'Quote not approved yet' : j.quote_total_cents != null ? money(j.quote_total_cents) : 'No quote — add line items after')})))]; });
    const send = h('input', {type: 'checkbox'}), sms = h('input', {type: 'checkbox', disabled: !opts.sms.ready}), email = h('input', {type: 'checkbox', disabled: !opts.email.ready});
    const sendOpts = h('div', {class: 'batch-send', hidden: true}, h('label', {class: 'field check'}, sms, h('span', {text: 'by text' + (opts.sms.ready ? '' : ' (not set up)')})), h('label', {class: 'field check'}, email, h('span', {text: 'by email' + (opts.email.ready ? '' : ' (not set up)')})));
    send.onchange = () => { sendOpts.hidden = !send.checked; };
    body.append(h('p', {class: 'muted', text: jobs.length + ' completed job' + (jobs.length === 1 ? '' : 's') + ' without an invoice. Each gets a draft invoice with the quote’s line items.'}), ...boxes.map(b => b[1]),
      h('label', {class: 'field check'}, send, h('span', {text: 'Send them to clients right away (jobs without a price stay as drafts)'})), sendOpts);
    return async () => {
      const r = await api('billing/batch', 'POST', {jobIds: boxes.filter(b => b[0].checked).map(b => b[0].value), send: send.checked, sms: sms.checked, email: email.checked});
      toast(r.created.length + ' invoice' + (r.created.length === 1 ? '' : 's') + ' created' + (r.sent.length ? ', ' + r.sent.length + ' sent' : '') + (r.skipped.length ? ' · ' + r.skipped.length + ' skipped' : ''));
      route();
    };
  }, 'Create invoices');
}
function paymentForm(inv) {
  const balance = inv.total_cents - inv.paid_cents, key = crypto.randomUUID();
  openDrawer('Collect payment', body => {
    const amount = h('input', {type: 'number', min: '0.01', step: '0.01', max: (balance / 100).toFixed(2), required: true, value: (balance / 100).toFixed(2)}); h('div', {class: 'money-input'}, amount);
    const method = select([['cash', 'Cash'], ['check', 'Check'], ['other', 'Other']], 'check', 'Select method'); method.required = true;
    const ref = h('input', {maxLength: 200, placeholder: 'Check number or note'});
    body.append(h('p', {class: 'muted', text: 'Balance due: ' + money(balance) + '. Use this for cash, checks and other offline payments. Card payments made through a Stripe payment link are recorded automatically. Recording a payment here switches off any Stripe link already sent, so the client can’t pay the old amount.'}), field('Amount', amount), field('Method', method), field('Reference (optional)', ref));
    return async () => {
      const r = await api('workflows/record-payment', 'POST', {id: inv.id, amount_cents: Math.round(Number(amount.value) * 100), provider: method.value, reference: ref.value.trim() || null, key});
      toast(r.duplicate ? 'Payment was already recorded' : 'Payment recorded'); route();
    };
  }, 'Record payment');
}

PAGES.payments = async (root, id, params) => {
  await listPage(root, params, {table: 'payments', path: 'payments', title: 'Payments', sub: 'Cash, check and other payments recorded against invoices.',
    emptyTitle: 'No payments yet', emptyText: 'Payments recorded on invoices appear here.', href: r => '#/invoices/' + enc(r.invoice_id),
    cols: [{label: 'Client', render: r => h('div', {class: 'person'}, initials(r.customer_name), two(r.customer_name, 'Invoice #' + docNo({id: r.invoice_id, number: r.invoice_number})))}, {label: 'Date', render: r => fmtDate(r.created_at)}, {label: 'Method', render: r => r.provider[0].toUpperCase() + r.provider.slice(1) + (r.reference ? ' · ' + r.reference : '')}, {label: 'Amount', num: true, render: r => money(r.amount_cents)}]});
};

PAGES.expenses = async (root, id, params) => {
  await listPage(root, params, {table: 'expenses', path: 'expenses', title: 'Expenses', newLabel: 'New expense', sub: 'Job costs — dump fees, labor, fuel and equipment.',
    emptyTitle: 'No expenses yet', emptyText: 'Track job costs to compare actual against estimated profit.', href: r => '#/jobs/' + enc(r.job_id),
    cols: [{label: 'Category', render: r => two(r.category, fmtDate(r.created_at))}, {label: 'Job', render: r => '#' + shortId(r.job_id)}, {label: 'Weight', num: true, hideSm: true, render: r => r.weight_lb != null ? r.weight_lb.toLocaleString() + ' lb' : '—'}, {label: 'Amount', num: true, render: r => money(r.amount_cents)}]});
};

PAGES.schedule = async (root, id, params) => {
  const base = params.get('week') ? new Date(params.get('week') + 'T00:00:00') : new Date();
  const start = new Date(base.getFullYear(), base.getMonth(), base.getDate() - ((base.getDay() + 6) % 7));
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7);
  const ymd = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const shift = n => '#/schedule?week=' + ymd(new Date(start.getFullYear(), start.getMonth(), start.getDate() + n));
  // Start a week early so multi-day jobs that began last week still show; a day late for all-day dates stored in UTC.
  const [jobs, unscheduled] = await Promise.all([api('jobs?' + qs({visits: 1, scheduled_start_from: new Date(start - 7 * 86400000).toISOString(), scheduled_start_to: new Date(end.getTime() + 86400000).toISOString(), limit: 100})), api('jobs?' + qs({status: 'unscheduled', limit: 20}))]);
  const label = start.toLocaleDateString(undefined, {month: 'short', day: 'numeric'}) + ' – ' + new Date(end - 86400000).toLocaleDateString(undefined, {month: 'short', day: 'numeric', year: 'numeric'});
  root.append(pageHead('Schedule', label,
    h('a', {class: 'btn', href: '#/schedule', text: 'Today'}), h('a', {class: 'icon-btn', href: shift(-7), 'aria-label': 'Previous week'}, icon('left')), h('a', {class: 'icon-btn', href: shift(7), 'aria-label': 'Next week'}, icon('right')),
    btn('New job', () => recordForm('jobs', null, {}, x => go('jobs/' + enc(x))), 'primary', 'plus')));
  const week = h('div', {class: 'week'}), today = ymd(new Date());
  for (let i = 0; i < 7; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i), key = ymd(d);
    const dayJobs = jobs.filter(j => j.status !== 'cancelled' && jobCovers(j, key)).sort((a, b) => (b.all_day || 0) - (a.all_day || 0) || a.scheduled_start.localeCompare(b.scheduled_start));
    const label = j => j.all_day ? 'All day' : jobFirstDay(j) === key ? fmtTime(j.scheduled_start) : 'Cont.';
    const at9 = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 9).toISOString();
    week.append(h('div', {class: 'day' + (key === today ? ' today' : '') + (i > 4 ? ' weekend' : '')},
      h('div', {class: 'day-head'}, h('span', {text: d.toLocaleDateString(undefined, {weekday: 'short'})}), h('strong', {text: String(d.getDate())}), h('button', {class: 'day-add', type: 'button', 'aria-label': 'New job on ' + d.toLocaleDateString(), title: 'New job on this day', onclick: () => recordForm('jobs', null, {scheduled_start: at9}, x => go('jobs/' + enc(x)))}, icon('plus'))),
      h('div', {class: 'day-body'}, ...dayJobs.map(j => h('a', {class: 'event s-' + j.status + (j.all_day ? ' all-day' : ''), href: '#/jobs/' + enc(j.id)}, h('b', {text: label(j) + ' · ' + j.title}), h('span', {text: j.customer_name || ''}))))));
  }
  root.append(h('div', {class: 'card'}, week));
  if (unscheduled.length) {
    const c = card('Unscheduled jobs', h('ul', {class: 'list-plain'}, ...unscheduled.map(j => h('li', null, h('a', {href: '#/jobs/' + enc(j.id)}, two(j.title, j.customer_name)), btn('Schedule', () => recordForm('jobs', j), 'sm', 'calendar')))));
    c.style.marginTop = '18px'; root.append(c);
  }
};

function quoteFromEstimate(input, d) {
  const hours = input.hours * input.days;
  const summary = 'Junk removal — ' + input.workers + '-person crew, about ' + (Math.round(hours * 10) / 10) + ' hour' + (hours === 1 ? '' : 's') + (input.weightLb ? ', est. ' + Number(input.weightLb).toLocaleString() + ' lb hauled and disposed' : '');
  quoteDrawer({summary, priceCents: d.quoteCents, costCents: d.costCents});
}
// Creates a one-line quote from a price worked out elsewhere (job costing). after(quoteId) runs before opening it.
function quoteDrawer({summary, priceCents, costCents, after}) {
  const d = {quoteCents: priceCents, costCents};
  let created = null;
  openDrawer('Create quote', async body => {
    const picker = clientPicker({allowNew: true}), client = picker.hidden, newClient = newClientFields(false);
    const propSel = h('select', null, h('option', {value: '', text: 'Choose a client first'}));
    const desc = h('textarea', {value: summary, maxLength: 4000, required: true});
    const price = h('input', {type: 'number', min: '0', step: '0.01', required: true, value: (d.quoteCents / 100).toFixed(2)}); h('div', {class: 'money-input'}, price);
    const propField = field('Property', propSel);
    client.addEventListener('change', async () => {
      const isNew = client.value === NEW_CLIENT;
      newClient.show(isNew, picker.typed()); propField.hidden = isNew;
      const opts = client.value && !isNew ? await options('properties?' + qs({customer_id: client.value, limit: 100}), p => p.address) : [];
      propSel.replaceChildren(h('option', {value: '', text: client.value ? (opts.length ? 'No property' : 'No properties on file') : 'Choose a client first'}), ...opts.map(([v, l]) => h('option', {value: v, text: l})));
      if (opts.length === 1) propSel.value = opts[0][0];
    });
    body.append(field('Client', picker.input, 'Start typing a name, phone or email. Not on file yet? Choose “Add new client”.'), newClient.node, propField, field('Line item description', desc, 'This is what the customer sees on the quote.'), field('Quote price', price, 'Estimated cost ' + money(d.costCents) + ' is saved for profit tracking.'));
    return async () => {
      let customer = client.value, property = propSel.value || null;
      if (!customer) throw new Error('Choose a client — start typing their name, or add a new client');
      if (customer === NEW_CLIENT) { if (!created) created = await createClient(newClient.collect()); customer = created.id; property = created.propertyId; }
      const q = await api('quotes', 'POST', {customer_id: customer, property_id: property, total_cents: 0, estimated_cost_cents: d.costCents});
      await api('quote_line_items', 'POST', {quote_id: q.id, description: desc.value.trim(), quantity: 1, unit_price_cents: Math.round(Number(price.value) * 100), position: 0});
      await api('workflows/quote-recalculate', 'POST', {id: q.id});
      if (after) await after(q.id);
      toast('Quote created' + (created ? ' for new client ' + created.name : '') + ' — use Print / PDF to send it'); go('quotes/' + enc(q.id));
    };
  }, 'Create quote');
}
PAGES.estimator = async root => {
  root.append(pageHead('Job costing', 'Price junk removal jobs from crew time, disposal weight and target margin.'));
  const defs = [['workers', 'Crew size', 3, 'number', 1], ['hours', 'Hours per day', 8, 'number', 0.25], ['days', 'Days', 1, 'number', 0.5], ['wageCents', 'Hourly wage', 2000, 'money'], ['weightLb', 'Estimated weight (lb)', 1000, 'number', 1], ['disposalCentsPerLb', 'Disposal cost per lb (¢)', 5.2, 'number', 0.1], ['mileageCents', 'Travel & fuel', 0, 'money'], ['overheadCents', 'Other costs', 0, 'money'], ['marginBps', 'Target margin (%)', 4500, 'pct']];
  const inputs = {}, body = h('div', {class: 'card-body'});
  const grid = h('div', {class: 'row2'});
  for (const [k, label, v, type, step] of defs) {
    const c = h('input', {type: 'number', min: '0', step: type === 'money' ? '0.01' : type === 'pct' ? '0.5' : String(step), required: true, value: type === 'money' ? (v / 100).toFixed(2) : type === 'pct' ? v / 100 : v});
    if (type === 'money') h('div', {class: 'money-input'}, c);
    if (type === 'pct') c.max = '99';
    inputs[k] = {c, type}; grid.append(field(label, c));
  }
  const result = h('div', {class: 'card-body est-result'}, h('p', {class: 'muted', text: 'Enter job details and calculate.'}));
  const form = h('form', null, body, h('div', {class: 'drawer-foot'}, h('button', {class: 'btn primary', type: 'submit', text: 'Calculate price'})));
  body.append(grid);
  form.onsubmit = async e => {
    e.preventDefault();
    const input = Object.fromEntries(Object.entries(inputs).map(([k, {c, type}]) => [k, type === 'money' ? Math.round(Number(c.value) * 100) : type === 'pct' ? Math.round(Number(c.value) * 100) : Number(c.value)]));
    await act(async () => {
      const d = await api('estimate', 'POST', input);
      result.replaceChildren(h('span', {class: 'muted', text: 'Recommended price'}), h('div', {class: 'hero mono', text: money(d.quoteCents)}),
        ...[['Labor', d.laborCents], ['Disposal', d.disposalCents], ['Total cost', d.costCents], ['Profit', d.profitCents]].map(([l, v]) => h('div', null, h('span', {class: 'muted', text: l}), h('span', {class: 'mono' + (l === 'Profit' ? ' profit-pos' : ''), text: money(v)}))),
        btn('Create quote from this price', () => quoteFromEstimate(input, d), 'gold', 'quote'));
    });
  };
  root.append(h('div', {class: 'grid detail'}, h('div', {class: 'card'}, h('div', {class: 'card-head'}, h('h3', {text: 'Job inputs'})), form), h('div', {class: 'card'}, h('div', {class: 'card-head'}, h('h3', {text: 'Estimate'})), result)));
};

/* ---------- Signed-in user ---------- */
let ME = null;
async function loadMe() {
  try { ME = await api('auth/me'); } catch { return; }
  setupBell();
  const label = ME.name || ME.username;
  $('#avatar-btn').textContent = label.split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();
  $('#foot-user').textContent = 'Signed in as ' + ME.username;
  const menu = $('#user-menu'), btn = $('#avatar-btn');
  menu.replaceChildren(
    h('div', {class: 'who'}, h('div', {class: 'cell-main', text: label}), h('div', {class: 'cell-sub', text: '@' + ME.username + ' · ' + (ME.role === 'owner' ? 'Owner' : 'Team member')})),
    h('button', {type: 'button', role: 'menuitem', onclick: () => { menu.hidden = true; go('settings/account'); }}, icon('users'), h('span', {text: 'Account & password'})),
    h('button', {type: 'button', role: 'menuitem', onclick: () => { menu.hidden = true; go('settings/integrations'); }}, icon('plug'), h('span', {text: 'Integrations'})),
    h('button', {type: 'button', role: 'menuitem', onclick: async () => { try { await api('auth/logout', 'POST', {}); } finally { location.replace('/login'); } }}, icon('back'), h('span', {text: 'Sign out'})));
  btn.onclick = e => { e.stopPropagation(); menu.hidden = !menu.hidden; };
  document.addEventListener('click', e => { if (!menu.contains(e.target)) menu.hidden = true; });
}

/* ---------- Notifications ---------- */
function setupBell() {
  if ($('#bell-btn')) return;
  const count = h('span', {class: 'bell-count', hidden: true});
  const b = h('button', {class: 'icon-btn bell', id: 'bell-btn', type: 'button', 'aria-label': 'Notifications', 'aria-haspopup': 'menu'}, icon('bell'), count);
  const menu = h('div', {class: 'menu bell-menu', role: 'menu', hidden: true});
  const wrap = h('div', {class: 'user-menu'}, b, menu);
  $('.topbar-right').prepend(wrap);
  const refresh = async () => {
    let n; try { n = await api('notifications'); } catch { return; }
    count.hidden = !n.unread; count.textContent = n.unread > 9 ? '9+' : String(n.unread);
    b.setAttribute('aria-label', n.unread ? n.unread + ' new notifications' : 'Notifications');
    menu.replaceChildren(h('div', {class: 'who'}, h('div', {class: 'cell-main', text: 'Notifications'})),
      ...(n.items.length ? n.items.map(x => h('button', {type: 'button', role: 'menuitem', class: x.unread ? 'unread' : '', onclick: () => { menu.hidden = true; if (x.link) location.hash = x.link; }},
        h('span', {class: 'grow'}, h('span', {class: 'cell-main', text: x.title}), x.body ? h('span', {class: 'cell-sub', text: x.body}) : null, h('span', {class: 'cell-sub', text: fmtDateTime(x.created_at)})))) : [h('div', {class: 'empty', text: 'Client approvals, deposits and requests show up here.'})]));
  };
  b.onclick = async e => { e.stopPropagation(); menu.hidden = !menu.hidden; if (!menu.hidden) { await refresh(); if (!count.hidden) { await api('notifications/read', 'POST', {}).catch(() => {}); count.hidden = true; } } };
  document.addEventListener('click', e => { if (!wrap.contains(e.target)) menu.hidden = true; });
  refresh(); setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, 60000);
}

/* ---------- Settings ---------- */
const copyBtn = input => btn('Copy', async () => { try { await navigator.clipboard.writeText(input.value); toast('Copied'); } catch { input.select(); toast('Press Ctrl+C to copy'); } }, 'sm');
const copyRow = value => { const i = h('input', {value, readOnly: true, onfocus: e => e.target.select()}); return h('div', {class: 'copy-row'}, i, copyBtn(i)); };
const statusBadge = (on, onText = 'Connected', offText = 'Not connected') => h('span', {class: 'badge ' + (on ? 'b-green' : 'b-gray'), text: on ? onText : offText});
const logo = (abbr, color) => { const l = h('div', {class: 'logo-box', text: abbr}); l.style.background = color; return l; };
function simpleForm(fields, submitLabel, onSubmit, cls = 'primary') {
  const err = h('div', {class: 'form-error', hidden: true}), submit = h('button', {class: 'btn ' + cls, type: 'submit', text: submitLabel});
  const f = h('form', null, err, ...fields, h('div', null, submit));
  f.onsubmit = async e => { e.preventDefault(); err.hidden = true; submit.disabled = true; try { await onSubmit(); } catch (x) { err.textContent = x.message; err.hidden = false; } finally { submit.disabled = false; } };
  return f;
}

PAGES.settings = async (root, tab, params) => {
  if (!ME) await loadMe();
  const crew = ME?.role !== 'owner' && ME?.access === 'crew';
  if (!tab) tab = crew ? 'account' : 'all';
  const tabs = crew ? [['account', 'Account']] : [['all', 'All settings'], ['account', 'Account'], ['company', 'Company'], ['integrations', 'Integrations'], ['forms', 'Checklists'], ['fields', 'Custom fields'], ['junk', 'Junk removal'], ['usage', 'Usage & health'], ...(ME?.role === 'owner' ? [['features', 'Features']] : []), ...(ME?.role === 'owner' ? [['team', 'Team'], ['activity', 'Activity']] : [])];
  if (!tabs.some(([t]) => t === tab) || !SETTINGS[tab]) tab = 'account';
  root.append(pageHead('Settings', 'Your account, team access and connected apps.'));
  const nav = h('div', {class: 'tabs card'}); nav.style.marginBottom = '18px';
  for (const [t, label] of tabs) nav.append(h('a', {href: '#/settings/' + t, class: t === tab ? 'active' : '', text: label}));
  root.append(nav);
  await SETTINGS[tab](root, params);
};
const SETTINGS = {};

SETTINGS.company = async root => {
  const co = await api('company');
  const f = {}; const inp = (k, opts = {}) => (f[k] = h(opts.area ? 'textarea' : 'input', {value: co[k] || '', maxLength: opts.max || 200, ...(opts.type ? {type: opts.type} : {})}));
  const form = simpleForm([
    h('div', {class: 'row2'}, field('Company name', inp('name', {max: 100})), field('Tagline', inp('tagline', {max: 100}))),
    h('div', {class: 'row2'}, field('Phone', inp('phone', {max: 40, type: 'tel'})), field('Email', inp('email', {type: 'email'}))),
    h('div', {class: 'row2'}, field('Website', inp('website')), field('Business address', inp('address', {max: 300}))),
    field('Home base (where the trucks start)', inp('homeBase', {max: 300}), 'Day routes and job mileage start and end here. Not shown to customers. Leave empty to use the business address.'),
    field('Quote terms', inp('quoteTerms', {area: true, max: 1500}), 'Printed at the bottom of every quote.'),
    field('Invoice terms', inp('invoiceTerms', {area: true, max: 1500}), 'Printed at the bottom of every invoice.'),
    field('Venmo link', inp('venmo', {max: 300}), 'Shown as “Pay with Venmo” on invoices: the client’s invoice page, the printed/PDF invoice and the invoice email. Leave empty to hide it.'),
    field('Payment due', (f.paymentTermsDays = select([['0', 'On receipt'], ['7', '7 days after sending'], ['15', '15 days after sending'], ['30', '30 days after sending']], co.paymentTermsDays || '0', 'Payment due')), 'Sets the due date when you send an invoice. Overdue invoices are flagged.'),
  ], 'Save company details', async () => { await api('company', 'POST', Object.fromEntries(Object.entries(f).map(([k, x]) => [k, x.value]))); toast('Company details saved'); route(); });
  root.append(card('Company details on quotes & invoices', h('div', {class: 'card-body'}, h('div', {class: 'note', text: 'Customers see these details and your logo on printed quotes and invoices — never the Jobfather name.'}), form)));
  root.lastChild.querySelector('.note').style.marginBottom = '16px';
  const hs = await api('hub/settings');
  const toggle = (k, label, hint) => { const i = h('input', {type: 'checkbox', checked: !!hs[k], onchange: () => act(async () => { await api('hub/settings', 'POST', {[k]: i.checked}); toast('Saved'); })}); return h('div', null, h('label', {class: 'field check'}, i, h('span', {text: label})), hint ? h('div', {class: 'hint', text: hint}) : null); };
  const hub = card('Client hub', h('div', {class: 'card-body stack'},
    h('p', {class: 'muted', text: 'Each client gets a private page with your branding (sent with quotes, or from their client page) to approve and sign quotes, pay deposits and invoices, see upcoming appointments and request new work.'}),
    toggle('autoCreateJob', 'Create a job automatically when a client approves a quote', 'The job is created unscheduled, ready for you to book.'),
    toggle('allowRequests', 'Let clients request new work from their hub'),
    toggle('allowTips', 'Offer a tip (10%, 15%, 20% or custom) when clients pay online', 'Tips are recorded separately from the invoice and aren’t sent to QuickBooks.')));
  hub.style.marginTop = '18px'; root.append(hub);
};
SETTINGS.account = async root => {
  const username = h('input', {value: ME.username, required: true, autocomplete: 'username', maxLength: 64});
  const name = h('input', {value: ME.name || '', maxLength: 100, autocomplete: 'name'});
  const email = h('input', {type: 'email', value: ME.email || '', autocomplete: 'email', autocapitalize: 'none', spellcheck: false});
  const profile = simpleForm([h('div', {class: 'row2'}, field('Username', username, 'You can also sign in with this. Letters, numbers, . _ @ -'), field('Display name (optional)', name)), field('Email', email, 'You sign in with this, and password reset links are sent here.')], 'Save profile', async () => {
    await api('account', 'PATCH', {username: username.value.trim(), name: name.value.trim(), email: email.value.trim() || null}); toast('Profile saved'); ME = null; await loadMe(); route();
  });
  const cur = h('input', {type: 'password', required: true, autocomplete: 'current-password'}), nw = h('input', {type: 'password', required: true, minLength: 12, autocomplete: 'new-password'}), conf = h('input', {type: 'password', required: true, autocomplete: 'new-password'});
  const pw = simpleForm([field('Current password', cur), h('div', {class: 'row2'}, field('New password', nw, 'At least 12 characters.'), field('Confirm new password', conf))], 'Change password', async () => {
    if (nw.value !== conf.value) throw new Error('New passwords do not match');
    await api('account/password', 'POST', {current: cur.value, next: nw.value}); cur.value = nw.value = conf.value = ''; toast('Password changed — other devices were signed out');
  });
  const grid = h('div', {class: 'grid two'}, card('Profile', h('div', {class: 'card-body'}, profile)), card('Password', h('div', {class: 'card-body'}, pw)));
  root.append(grid);
  const mfa = await api('account/mfa');
  const mfaBody = h('div', {class: 'card-body'},
    h('p', {class: 'muted', text: mfa.enabled
      ? 'On since ' + fmtDate(mfa.enabledAt) + '. Signing in asks for a 6-digit code from your authenticator app. ' + mfa.recoveryCodesLeft + ' of 8 recovery codes left.'
      : 'Adds a second step after your password: a 6-digit code from an authenticator app on your phone (Google Authenticator, Microsoft Authenticator, 1Password, Authy…). Strongly recommended for owners.'}),
    mfa.enabled ? btn('Turn off two-step sign-in', disableMfa, 'danger') : btn('Turn on two-step sign-in', enableMfa, 'primary'));
  const sec = card('Two-step sign-in', mfaBody, statusBadge(mfa.enabled, 'On', 'Off'));
  sec.style.marginTop = '18px'; root.append(sec);
};
function enableMfa() {
  openDrawer('Turn on two-step sign-in', async body => {
    const [setup, {default: qrcode}] = await Promise.all([api('account/mfa/setup', 'POST', {}), import('/qrcode.js')]);
    const qr = qrcode(0, 'M'); qr.addData(setup.otpauth); qr.make();
    const img = h('img', {class: 'qr', src: qr.createDataURL(5, 2), alt: 'QR code for your authenticator app', width: 200, height: 200});
    const code = h('input', {inputmode: 'numeric', autocomplete: 'one-time-code', maxLength: 6, required: true, placeholder: '123456'});
    body.append(
      h('p', {text: '1. Open your authenticator app and scan this code. On this phone? Tap “Open in authenticator app” instead.'}), img,
      h('p', null, h('a', {href: setup.otpauth, text: 'Open in authenticator app'})),
      field('Or type this key into the app', h('input', {value: setup.secret.replace(/(.{4})/g, '$1 ').trim(), readOnly: true, onfocus: e => e.target.select()})),
      field('2. Enter the 6-digit code it shows', code));
    return async () => { const r = await api('account/mfa/enable', 'POST', {code: code.value.trim()}); setTimeout(() => showRecoveryCodes(r.recoveryCodes)); };
  }, 'Turn on');
}
function showRecoveryCodes(codes) {
  openDrawer('Save your recovery codes', body => {
    body.append(h('div', {class: 'note warn', text: 'If you lose your phone, each of these codes can be used once instead of an authenticator code. Save them somewhere safe now — they won’t be shown again.'}),
      h('pre', {class: 'recovery-codes', text: codes.join('\n')}),
      btn('Copy codes', async () => { try { await navigator.clipboard.writeText(codes.join('\n')); toast('Copied'); } catch { toast('Select the codes and copy them', true); } }, 'sm'));
    return async () => { route(); };
  }, 'I saved them');
}
function disableMfa() {
  openDrawer('Turn off two-step sign-in', body => {
    const pw = h('input', {type: 'password', required: true, autocomplete: 'current-password'});
    body.append(h('p', {class: 'muted', text: 'Your account will be protected by your password only.'}), field('Confirm your password', pw));
    return async () => { await api('account/mfa/disable', 'POST', {password: pw.value}); toast('Two-step sign-in turned off'); route(); };
  }, 'Turn off');
}

SETTINGS.team = async root => {
  const users = await api('users');
  const pending = users.filter(u => !u.approved && !u.disabled), team = users.filter(u => u.approved || u.disabled);
  // New employees who signed themselves up wait here until an owner approves them.
  if (pending.length) {
    const c = card('Waiting for approval', h('ul', {class: 'list-plain'}, ...pending.map(u => h('li', null,
      h('div', {class: 'person'}, initials(u.name || u.email), two(u.name || u.email, (u.email || '') + ' · signed up ' + fmtDate(u.created_at))),
      h('div', {class: 'actions'},
        btn('Approve as crew', () => act(async () => { await api('users/' + u.id + '/decide', 'POST', {approve: true, access: 'crew'}); toast((u.name || u.email) + ' can sign in now'); route(); }), 'sm primary'),
        btn('Approve as office', () => act(async () => { await api('users/' + u.id + '/decide', 'POST', {approve: true, access: 'office'}); toast((u.name || u.email) + ' can sign in now'); route(); }), 'sm'),
        btn('Decline', () => act(async () => { if (!confirm('Decline ' + (u.name || u.email) + '? They won’t be able to sign in.')) return; await api('users/' + u.id + '/decide', 'POST', {approve: false}); toast('Declined'); route(); }), 'sm ghost'))))));
    c.classList.add('card-attention'); c.style.marginBottom = '18px'; root.append(c);
  }
  const list = h('ul', {class: 'list-plain'}, ...team.map(u => h('li', null,
    h('div', {class: 'person'}, initials(u.name || u.email || u.username), two((u.name || u.email || u.username) + (u.id === ME.id ? ' (you)' : ''), [u.email || '@' + u.username, LEVELS[levelOfUser(u)], u.hourly_rate_cents ? money(u.hourly_rate_cents) + '/hr' : null, 'added ' + fmtDate(u.created_at)].filter(Boolean).join(' · '))),
    h('div', {class: 'actions'}, u.disabled ? h('span', {class: 'badge b-gray', text: u.approved ? 'Disabled' : 'Declined'}) : null, u.invited && !u.disabled ? h('span', {class: 'badge b-amber', text: 'Hasn’t set a password'}) : null, u.mfa ? h('span', {class: 'badge b-green', text: '2-step on'}) : null,
      u.id !== ME.id && u.mfa ? btn('Reset 2-step', () => act(async () => { if (!confirm('Turn off two-step sign-in for ' + (u.name || u.username) + '? Use this if they lost their phone. They can turn it back on afterwards.')) return; await api('users/' + u.id + '/mfa-reset', 'POST', {}); toast('Two-step sign-in turned off'); route(); }), 'sm') : null,
      u.id === ME.id ? btn('Change password', changeOwnPassword, 'sm') : u.disabled ? null : btn(u.invited ? 'Setup link' : 'Change password', () => passwordHelp(u), 'sm'),
      u.id === ME.id ? null : btn(u.disabled ? 'Enable' : 'Disable', () => act(async () => { await api('users/' + u.id, 'PATCH', {disabled: !u.disabled}); toast(u.disabled ? 'Account enabled' : 'Account disabled'); route(); }), 'sm' + (u.disabled ? '' : ' danger')),
      btn('Edit', () => editAccess(u), 'sm ghost'),
      // Owners (and you) can't be deleted; workers can.
      u.role === 'owner' || u.id === ME.id ? null : btn('Delete', () => act(async () => {
        if (!confirm('Delete ' + (u.name || u.email || u.username) + '? They won’t be able to sign in and will leave the team list. Their past timesheets and job history are kept.')) return;
        await api('users/' + u.id + '/delete', 'POST', {}); toast((u.name || u.username) + ' deleted'); route();
      }), 'sm ghost danger')))));
  root.append(card('Team members', list, btn('Add team member', addUser, 'sm primary', 'plus')));
  const note = h('div', {class: 'note', text: 'Owner: everything, including the team, pay rates and the activity log. Office: everything else (clients, quotes, jobs, invoices, integrations). Crew: only the jobs they’re assigned to and their own time — no prices or customer lists. Employees can also create their own account from the sign-in page (“Create an account”); they show up above for you to approve.'});
  note.style.marginTop = '14px'; root.append(note);
};
const LEVELS = {owner: 'Owner', office: 'Office', crew: 'Crew'};
const levelOfUser = u => u.role === 'owner' ? 'owner' : u.access === 'crew' ? 'crew' : 'office';
const levelBody = lv => lv === 'owner' ? {role: 'owner'} : {role: 'member', access: lv};
const levelSelect = v => select([['crew', 'Crew — assigned jobs and own time only'], ['office', 'Office — everything except team and pay'], ['owner', 'Owner — everything']], v, 'Access');
function editAccess(u) {
  openDrawer('Edit ' + (u.name || u.username), body => {
    const lv = levelSelect(levelOfUser(u)), rate = h('input', {type: 'number', min: '0', step: '0.01', value: u.hourly_rate_cents ? (u.hourly_rate_cents / 100).toFixed(2) : ''});
    const name = h('input', {value: u.name || '', maxLength: 100}), email = h('input', {type: 'email', value: u.email || '', autocapitalize: 'none', spellcheck: false});
    if (u.id === ME.id) lv.disabled = true;
    body.append(h('div', {class: 'row2'}, field('Name', name), field('Email', email, 'They sign in with this, and password links go here.')),
      field('Access', lv, u.id === ME.id ? 'You can’t change your own access.' : 'Changing access signs them out so it applies right away.'), field('Hourly rate ($)', rate, 'Used for labor cost on jobs and timesheets. Only owners see it.'));
    return async () => {
      const b = {hourlyRateCents: Math.round(Number(rate.value || 0) * 100)};
      if (name.value.trim() !== (u.name || '')) b.name = name.value.trim();
      if (email.value.trim().toLowerCase() !== (u.email || '')) b.email = email.value.trim() || null;
      if (u.id !== ME.id && lv.value !== levelOfUser(u)) Object.assign(b, levelBody(lv.value));
      await api('users/' + u.id, 'PATCH', b); toast('Saved'); route();
    };
  }, 'Save');
}
// Shows a link the owner can copy and send themselves (text, email) when automatic email isn't working.
function showLink(title, url, who) {
  openDrawer(title, body => {
    const box = h('input', {value: url, readOnly: true, onfocus: e => e.target.select()});
    body.append(h('p', {class: 'muted', text: 'Send this link to ' + who + ' (text or email). It works once' + (/invite=/.test(url) ? ' and expires in 7 days.' : ' and expires in 1 hour.')}), field('Link', box),
      btn('Copy link', () => act(async () => { await navigator.clipboard.writeText(url); toast('Link copied'); }), 'primary'));
    return null;
  });
}
function addUser() {
  openDrawer('Add team member', body => {
    const name = h('input', {maxLength: 100, placeholder: 'e.g. Mike Rivera'}), email = h('input', {type: 'email', required: true, autocapitalize: 'none', spellcheck: false, placeholder: 'name@example.com'}), role = levelSelect('crew');
    const usePw = h('input', {type: 'checkbox'}), pw = h('input', {type: 'text', minLength: 12, value: tempPassword()});
    const pwField = field('Temporary password', pw, 'Share it privately. They can change it under Settings → Account.'); pwField.hidden = true;
    usePw.onchange = () => { pwField.hidden = !usePw.checked; };
    body.append(h('div', {class: 'row2'}, field('Name', name), field('Email', email, 'They sign in with this.')), field('Access', role),
      h('label', {class: 'check-inline'}, usePw, h('span', {text: 'Set a temporary password instead of emailing a setup link'})), pwField);
    return async () => {
      const r = await api('users', 'POST', {name: name.value.trim(), email: email.value.trim(), ...(usePw.checked ? {password: pw.value} : {}), ...levelBody(role.value)});
      route();
      if (r.sent) toast('Added — we emailed ' + email.value.trim() + ' a link to set their password');
      else if (r.url) { toast('Added. The email couldn’t be sent, so copy the setup link instead.'); const who = name.value.trim() || email.value.trim(); setTimeout(() => showLink('Setup link for ' + who, r.url, who)); }// after this drawer closes
      else toast('Team member added');
    };
  }, 'Add member');
}
// Your own password: needs the current one.
function changeOwnPassword() {
  openDrawer('Change your password', body => {
    const cur = h('input', {type: 'password', required: true, autocomplete: 'current-password'}), nw = h('input', {type: 'password', required: true, minLength: 12, autocomplete: 'new-password'}), conf = h('input', {type: 'password', required: true, autocomplete: 'new-password'});
    body.append(field('Current password', cur), field('New password', nw, 'At least 12 characters.'), field('Confirm new password', conf));
    return async () => {
      if (nw.value !== conf.value) throw new Error('New passwords don’t match');
      await api('account/password', 'POST', {current: cur.value, next: nw.value}); toast('Password changed — your other devices were signed out');
    };
  }, 'Change password');
}
// Someone else's password (owners): set a new one directly, or send them a link to choose their own.
function passwordHelp(u) {
  const who = u.name || u.email || u.username, invite = !!u.invited;
  openDrawer((invite ? 'Setup link for ' : 'Change password for ') + who, body => {
    const linkBtns = h('div', {class: 'actions'},
      u.email ? btn('Email them a ' + (invite ? 'setup' : 'reset') + ' link', () => act(async () => { await api('users/' + u.id + '/link', 'POST', {}); toast('Link emailed to ' + u.email); }), invite ? 'primary' : '') : null,
      btn('Copy a link instead', () => act(async () => { const r = await api('users/' + u.id + '/link', 'POST', {copy: true}); showLink((invite ? 'Setup' : 'Reset') + ' link for ' + who, r.url, who); }), ''));
    if (invite) { body.append(h('p', {class: 'muted', text: who + ' hasn’t chosen a password yet. Send them a new setup link.'}), linkBtns); return null; }
    const pw = h('input', {type: 'text', required: true, minLength: 12, value: tempPassword(), autocomplete: 'off'}), conf = h('input', {type: 'text', required: true, autocomplete: 'off'});
    body.append(field('New password', pw, 'At least 12 characters. Pick your own or keep this one. Share it privately.'), field('Confirm new password', conf, 'Type it again.'),
      h('p', {class: 'muted', text: 'They’ll be signed out everywhere and use this password next time.'}),
      h('div', {class: 'pw-alt'}, h('div', {class: 'cell-sub', text: 'Or let them choose their own:'}), linkBtns));
    return async () => {
      if (pw.value !== conf.value) throw new Error('The passwords don’t match');
      await api('users/' + u.id, 'PATCH', {password: pw.value}); toast('Password changed for ' + who); route();
    };
  }, 'Save new password');
}
function tempPassword() { const a = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'; return Array.from(crypto.getRandomValues(new Uint8Array(16)), b => a[b % a.length]).join(''); }

SETTINGS.activity = async root => {
  const rows = await api('audit');
  const backup = card('Backup', h('div', {class: 'card-body'},
    h('p', {class: 'muted', text: 'Download a copy of all clients, requests, quotes, jobs, invoices, payments, expenses and messages as one file. Passwords and connection keys are never included. Cloudflare also keeps 7 days of automatic restore points for the database. Download one monthly and keep it with your business records.'}),
    h('a', {class: 'btn', href: '/api/admin/export', download: '', text: 'Download backup'})));
  backup.style.marginBottom = '18px'; root.append(backup);
  root.append(card('Recent activity', rows.length ? h('ul', {class: 'list-plain'}, ...rows.map(r => h('li', null, two(r.action.replace(/\./g, ' › '), [r.username ? '@' + r.username : 'system', r.detail].filter(Boolean).join(' · ')), h('span', {class: 'cell-sub', text: fmtDateTime(r.created_at)})))) : emptyState('No activity yet', 'Sign-ins, account changes and integration changes appear here.')));
};

function intCard(abbr, color, name, desc, badge, ...body) {
  return h('div', {class: 'card'}, h('div', {class: 'integration int-head'}, logo(abbr, color), h('div', {class: 'grow'}, h('div', {class: 'cell-main', text: name}), h('div', {class: 'cell-sub', text: desc})), badge), h('div', {class: 'int-body'}, ...body));
}
const steps = items => h('ol', {class: 'steps'}, ...items.map(x => h('li', null, ...(Array.isArray(x) ? x : [x]))));
const ext = (href, text) => h('a', {href, text, target: '_blank', rel: 'noopener noreferrer'});

SETTINGS.integrations = async (root, params) => {
  if (params.get('qb') === 'connected') toast('QuickBooks connected');
  if (params.get('qb_error')) toast(params.get('qb_error'), true);
  if (params.get('google') === 'connected') toast('Google Calendar connected');
  if (params.get('google_error')) toast(params.get('google_error'), true);
  const s = await api('integrations');
  if (!s.encryption) root.append(h('div', {class: 'note warn', text: 'Integrations are locked: the server encryption key (APP_ENCRYPTION_KEY) is not set. Ask whoever deployed the app to set it.'}));
  const stack = h('div', {class: 'stack'});

  // Stripe
  if (s.stripe.connected) {
    stack.append(intCard('S', '#635bff', 'Stripe', 'Card payments on invoices. Paid invoices update automatically.', statusBadge(true, s.stripe.mode === 'live' ? 'Connected' : 'Connected · test mode'),
      h('div', {class: 'note', text: 'Account: ' + s.stripe.account + '. On any sent invoice, click “Copy payment link” to get a Stripe link (buy.stripe.com) for the balance due, and text or email it to the client. They only see Stripe with your business name and logo, and the payment is recorded here automatically. Tip: in Stripe, Settings → Branding, upload your logo so it shows on the payment page.'}),
      h('div', null, btn('Disconnect Stripe', () => { if (confirm('Disconnect Stripe? Existing payment links will stop accepting cards.')) act(async () => { await api('integrations/stripe/disconnect', 'POST', {}); toast('Stripe disconnected'); route(); }); }, 'sm danger'))));
  } else {
    const key = h('input', {type: 'password', placeholder: 'sk_live_…', autocomplete: 'off', spellcheck: false});
    stack.append(intCard('S', '#635bff', 'Stripe', 'Card payments on invoices. Paid invoices update automatically.', statusBadge(false),
      steps([[ 'Sign in to ', ext('https://dashboard.stripe.com/apikeys', 'Stripe → Developers → API keys'), '.'], 'Next to “Secret key”, click Reveal and copy it (starts with sk_live_).', 'Paste it below and click Connect. The app sets up everything else (payment confirmations) for you.']),
      simpleForm([field('Stripe secret key', key, 'Stored encrypted. Only used to create payment pages and confirm payments.')], 'Connect Stripe', async () => { await api('integrations/stripe', 'POST', {secretKey: key.value}); toast('Stripe connected'); route(); })));
  }

  // QuickBooks
  const qb = s.quickbooks;
  const qbBody = [];
  if (!qb.connected) {
    const cid = h('input', {autocomplete: 'off', spellcheck: false, placeholder: qb.clientIdHint || ''}), sec = h('input', {type: 'password', autocomplete: 'off'}), envSel = select([['production', 'Production (real company)'], ['sandbox', 'Sandbox (testing)']], qb.environment, 'Environment');
    qbBody.push(
      steps([
        ['Go to ', ext('https://developer.intuit.com/app/developer/dashboard', 'developer.intuit.com'), ' and sign in with the same Intuit login you use for QuickBooks.'],
        'Click “Create an app” → QuickBooks Online and Payments → name it “Jobfather” → choose the Accounting scope.',
        'Open the app → Keys & credentials → Production. (Intuit asks a short questionnaire to unlock production keys — answer that it is a private app for your own company.)',
        ['Under Redirect URIs, add exactly this address and save:', copyRow(qb.redirectUri)],
        'Copy the Client ID and Client Secret into the boxes below, then click Save. Then click Connect to QuickBooks.',
      ]),
      simpleForm([h('div', {class: 'row2'}, field('Client ID', cid), field('Client Secret', sec)), field('Environment', envSel)], qb.configured ? 'Update keys' : 'Save keys', async () => { await api('integrations/quickbooks', 'POST', {clientId: cid.value, clientSecret: sec.value, environment: envSel.value}); toast('Keys saved — now click Connect to QuickBooks'); route(); }, qb.configured ? '' : 'primary'));
    if (qb.configured) qbBody.push(h('div', null, h('a', {class: 'btn gold', href: '/oauth/quickbooks/start'}, h('span', {text: 'Connect to QuickBooks'}))));
  } else {
    qbBody.push(h('div', {class: 'note', text: 'Connected to ' + (qb.company || 'your QuickBooks company') + (qb.environment === 'sandbox' ? ' (sandbox)' : '') + '. Clients, sent invoices, payments and job expenses are kept in step with QuickBooks — existing records were caught up when you connected, and new or edited ones follow' + (qb.autoSync ? ' automatically every 10 minutes.' : ' when you click Sync now.') + (qb.importCustomers ? ' Clients added or edited in QuickBooks also come into Jobfather.' : '')}));
    const itemSel = h('select', null, h('option', {value: '', text: 'Loading…'}));
    const payFrom = h('select', null, h('option', {value: '', text: 'Loading…'})), expAcct = h('select', null, h('option', {value: '', text: 'Loading…'}));
    const CATS = ['Labor', 'Dump / disposal fees', 'Fuel & mileage', 'Equipment rental', 'Supplies', 'Subcontractor', 'Other'];
    const catSels = Object.fromEntries(CATS.map(c => [c, h('select', null, h('option', {value: '', text: 'Loading…'}))]));
    let payFromTypes = {};
    api('integrations/quickbooks/items').then(items => {
      itemSel.replaceChildren(h('option', {value: '', text: items.length ? 'Choose a product/service' : 'No service items found in QuickBooks'}), ...items.map(i => h('option', {value: i.id, text: i.name})));
      if (qb.itemId) itemSel.value = qb.itemId;
    }).catch(e => itemSel.replaceChildren(h('option', {value: '', text: e.message})));
    api('integrations/quickbooks/accounts').then(a => {
      payFromTypes = Object.fromEntries(a.payFrom.map(x => [x.id, x.type]));
      payFrom.replaceChildren(h('option', {value: '', text: 'Choose bank or card account'}), ...a.payFrom.map(x => h('option', {value: x.id, text: x.name + ' (' + x.type + ')'})));
      expAcct.replaceChildren(h('option', {value: '', text: 'Choose expense account'}), ...a.expense.map(x => h('option', {value: x.id, text: x.name})));
      for (const [cat, sel] of Object.entries(catSels)) { sel.replaceChildren(h('option', {value: '', text: 'Use default'}), ...a.expense.map(x => h('option', {value: x.id, text: x.name}))); sel.value = qb.categoryAccounts[cat] || ''; }
      payFrom.value = qb.payFromAccountId || ''; expAcct.value = qb.expenseAccountId || '';
    }).catch(e => { for (const sel of [payFrom, expAcct, ...Object.values(catSels)]) sel.replaceChildren(h('option', {value: '', text: e.message})); });
    const auto = h('input', {type: 'checkbox', checked: qb.autoSync}), imp = h('input', {type: 'checkbox', checked: qb.importCustomers});
    qbBody.push(simpleForm([
      field('Product/service used on invoices', itemSel, 'Usually “Junk Removal” or “Services”. Create one in QuickBooks first if needed.'),
      h('div', {class: 'row2'}, field('Expenses paid from', payFrom, 'The bank or credit card account job costs come out of.'), field('Default expense account', expAcct, 'Used for any category not mapped below.')),
      h('details', null, h('summary', {text: 'Map expense categories to accounts (optional)'}), h('div', {class: 'row2 cat-map'}, ...CATS.map(c => field(c, catSels[c])))),
      h('label', {class: 'field check'}, auto, h('span', {text: 'Sync automatically every 10 minutes'})),
      h('label', {class: 'field check'}, imp, h('span', {text: 'Bring clients added in QuickBooks into Jobfather'})),
    ], 'Save sync settings', async () => {
      await api('integrations/quickbooks/options', 'POST', {itemId: itemSel.value, itemName: itemSel.selectedOptions[0]?.textContent, autoSync: auto.checked, importCustomers: imp.checked,
        payFromAccountId: payFrom.value || null, payFromType: payFromTypes[payFrom.value] || 'Bank', expenseAccountId: expAcct.value || null,
        categoryAccounts: Object.fromEntries(Object.entries(catSels).filter(([, sel]) => sel.value).map(([c, sel]) => [c, sel.value]))});
      toast('Sync settings saved'); route();
    }));
    if (!qb.itemId || !qb.expenseAccountId || !qb.payFromAccountId) qbBody.push(h('div', {class: 'note warn', text: !qb.itemId ? 'Choose the product/service above to start syncing.' : 'Choose “Expenses paid from” and a default expense account to also sync job expenses.'}));
    const last = qb.lastSync, p = qb.pending;
    const waiting = p ? [['clients', p.customers], ['invoices', p.invoices], ['payments', p.payments], ['expenses', p.expenses]].filter(([, n]) => n).map(([k, n]) => n + ' ' + k).join(', ') : '';
    qbBody.push(h('div', {class: 'note', text: (last ? 'Last sync ' + fmtDateTime(last.at) + ': ' + (last.error ? last.error : ['clients', 'imported', 'invoices', 'payments', 'expenses'].map(k => (last[k === 'clients' ? 'customers' : k] || 0) + ' ' + (k === 'imported' ? 'clients imported' : k)).join(', ') + (last.errors ? ', ' + last.errors + ' errors' : '')) : 'Not synced yet.') + (waiting ? ' · Waiting: ' + waiting + (last?.more ? ' (catching up in batches)' : '') : ' · Everything is up to date.')}));
    if (qb.errors.length) qbBody.push(h('div', {class: 'note warn'}, h('strong', {text: 'Needs attention'}), h('ul', null, ...qb.errors.map(e => h('li', {text: e.kind + ' ' + (['Client', 'Expense'].includes(e.kind) ? e.label : '#' + (e.number ?? shortId(e.label))) + ': ' + e.error}))), h('div', {class: 'cell-sub', text: 'Fix the record (or the issue in QuickBooks), then click Retry failed items.'})));
    qbBody.push(h('div', {class: 'actions'}, btn('Sync now', () => act(async () => { const r = await api('integrations/quickbooks/sync', 'POST', {}); toast('Synced ' + r.customers + ' clients, ' + r.invoices + ' invoices, ' + r.payments + ' payments, ' + r.expenses + ' expenses' + (r.imported ? ', imported ' + r.imported + ' clients' : '') + (r.errors ? ' — ' + r.errors + ' need attention' : '') + (r.more ? ' — more remaining, click again or wait' : '')); route(); }), 'primary'),
      qb.errors.length ? btn('Retry failed items', () => act(async () => { await api('integrations/quickbooks/retry', 'POST', {}); const r = await api('integrations/quickbooks/sync', 'POST', {}); toast('Retried — ' + (r.errors ? r.errors + ' still need attention' : 'all synced')); route(); })) : null,
      btn('Disconnect', () => { if (confirm('Disconnect QuickBooks? Nothing already in QuickBooks is deleted.')) act(async () => { await api('integrations/quickbooks/disconnect', 'POST', {}); toast('QuickBooks disconnected'); route(); }); }, 'danger')));
  }
  stack.append(intCard('QB', '#2ca01c', 'QuickBooks Online', 'Keeps clients, invoices, payments and job expenses in step with QuickBooks.', statusBadge(qb.connected, 'Connected', qb.configured ? 'Keys saved · not connected' : 'Not connected'), ...qbBody));

  // Website quote form
  try {
    const w = await api('integrations/website');
    const snippetBox = h('textarea', {readOnly: true, value: w.snippet, rows: 12, class: 'code', onfocus: e => e.target.select()});
    stack.prepend(intCard('W', '#1f3f9c', 'Website quote form', 'Older way to connect the website form (code snippet). Not needed if you use Quote requests by email.', statusBadge(!!w.last, 'Receiving', 'Waiting for first request'),
      h('div', {class: 'note', text: w.last ? 'Last request received ' + fmtDateTime(w.last.at) + ' (' + w.last.name + '). New submissions appear in Requests within seconds.' : 'Not receiving yet. The website runs WordPress with Gravity Forms; whoever manages the site adds the snippet below once (about 5 minutes). Nothing about the site’s look, speed or Google ranking changes, and the email notification keeps working.'}),
      steps([
        'Send the snippet below to your website person (use Copy). Ask them to add it with the free “Code Snippets” plugin, set to run everywhere, and activate it.',
        'If the quote form isn’t Gravity Forms form #1, they change the 1 in gform_after_submission_1 to the right form ID.',
        'Submit a test on the website’s Contact Us page; it shows up in Requests (and this card turns green).',
      ]),
      snippetBox,
      h('div', {class: 'actions'}, copyBtn(snippetBox),
        btn('Send test request', () => act(async () => { await api('integrations/website/test', 'POST', {}); toast('Test request created — see Requests'); route(); }), 'sm'),
        btn('Create a new key', () => { if (confirm('Create a new key? The snippet on the website must be updated, or website requests will stop arriving.')) act(async () => { await api('integrations/website/rotate', 'POST', {}); toast('New key created — send the updated snippet'); route(); }); }, 'sm ghost'))));
  } catch (e) { /* card unavailable */ }

  // Quote requests by email (replaces the website snippet): reads the form's notification emails in Gmail.
  try {
    const er = await api('email-requests'), owner = ME.role === 'owner';
    const from = h('input', {type: 'email', value: er.from, placeholder: 'e.g. wordpress@garbagegladiators.org', disabled: !owner});
    const subj = h('input', {value: er.subject, maxLength: 120, placeholder: 'e.g. New submission from Get A Quote (optional)', disabled: !owner});
    const on = h('input', {type: 'checkbox', checked: er.enabled, disabled: !owner});
    const out = h('div', {class: 'stack'});
    const preview = id => act(async () => {
      const p = await api('email-requests/' + enc(id) + '/preview', 'POST', {});
      out.replaceChildren(h('div', {class: 'note'}, h('strong', {text: 'Jobfather would create: '}), h('span', {text: [p.request.name || '(no name)', p.request.email, p.request.phone, p.request.location].filter(Boolean).join(' · ') + (p.photos ? ' · ' + p.photos + ' photo' + (p.photos > 1 ? 's' : '') : '')}),
        h('div', {class: 'cell-sub', text: p.request.description ? '“' + p.request.description.slice(0, 200) + '”' : 'No description found.'}),
        p.request.name || p.request.email || p.request.phone ? null : h('div', {class: 'profit-neg', text: 'No name, email or phone found — this doesn’t look like a form email.'})));
    });
    const recent = () => act(async () => {
      const list = await api('email-requests/recent');
      out.replaceChildren(list.length ? h('ul', {class: 'list-plain'}, ...list.map(m => h('li', null, h('div', {class: 'grow'}, h('div', {class: 'cell-main', text: m.subject || '(no subject)'}), h('div', {class: 'cell-sub', text: m.from + ' · ' + m.snippet})),
        h('div', {class: 'actions'}, btn('Preview', () => preview(m.id), 'sm ghost'), owner ? btn('Use this one', () => { from.value = m.fromEmail; subj.value = m.subject; toast('Filled in — check the preview, then turn it on and save'); preview(m.id); }, 'sm') : '',
          m.imported ? h('span', {class: 'badge b-green', text: 'Imported'}) : btn('Import', () => act(async () => { const r = await api('email-requests/' + enc(m.id) + '/import', 'POST', {}); toast(r.duplicate ? 'Already in Requests' : 'Request created'); recent(); }), 'sm ghost'))))) : emptyState('No recent emails', 'Nothing in the inbox from the last 30 days.'));
    });
    const body = !er.gmailReady ? [h('div', {class: 'note', text: 'Your website’s quote form already emails each request (with photos) to your Gmail. Jobfather can read those emails and create the client and request for you — no code on the website needed. First allow Jobfather to read the Gmail inbox (only form emails and client replies are kept).'}),
      owner ? (s.google.connected ? h('a', {class: 'btn primary', href: '/oauth/google/start?replies=1', text: 'Connect Gmail inbox'}) : h('p', {class: 'cell-sub', text: 'Connect Google first (Google Calendar & Gmail card below), then come back here.'})) : h('p', {class: 'cell-sub', text: 'Ask an owner to set this up.'})]
      : [er.gmailProblem ? h('div', {class: 'note warn-note'}, h('strong', {text: 'Gmail isn’t working yet. '}), h('span', {text: er.gmailProblem.message}),
          h('div', {class: 'actions'}, er.gmailProblem.url ? h('a', {class: 'btn primary sm', href: er.gmailProblem.url, target: '_blank', rel: 'noopener', text: er.gmailProblem.code === 'api_disabled' ? 'Enable the Gmail API' : 'Open Google Cloud'}) : null,
            er.gmailProblem.code === 'scope' || er.gmailProblem.code === 'expired' ? h('a', {class: 'btn primary sm', href: '/oauth/google/start?replies=1', text: 'Reconnect Google'}) : null,
            btn('Check again', () => route(), 'sm'))) : null,
        h('div', {class: 'note', text: er.last ? 'Last request read from email: ' + fmtDateTime(er.last.at) + ' (' + er.last.name + '). New form emails become requests within about 10 minutes.' : 'Find one of the quote form emails below and tap “Use this one”, check the preview, then turn it on. Photos (attached or linked) stay in Gmail/on the website and show on the request and the job.'}),
        h('div', {class: 'row2'}, field('Form emails come from', from), field('Subject contains', subj, 'Keep only the part that’s the same on every form email.')),
        h('label', {class: 'check-inline'}, on, h('span', {text: 'Create requests from these emails automatically'})),
        h('div', {class: 'actions'}, owner ? btn('Save', () => act(async () => { await api('email-requests', 'POST', {from: from.value.trim(), subject: subj.value.trim(), enabled: on.checked}); toast(on.checked ? 'On — new form emails become requests' : 'Saved'); route(); }), 'primary') : '', btn('Show recent emails', recent, 'sm')),
        out,
        h('p', {class: 'cell-sub', text: 'Once this works you can remove the Jobfather code snippet from the website (Code Snippets plugin). If both are on, the same request is only created once.'})];
    stack.prepend(intCard('@', '#c5221f', 'Quote requests by email', 'Website form emails in Gmail → client + request, with photos.', statusBadge(er.enabled && er.gmailReady, 'On', 'Off'), ...body));
  } catch (e) { /* card unavailable */ }

  // Google Drive storage for photos (optional).
  try {
    const d = await api('drive'), owner = ME.role === 'owner';
    const moveAll = () => act(async () => {
      let r, total = 0;
      do { r = await api('drive/move', 'POST', {}); total += r.moved; toast('Moved ' + total + ' so far…'); } while (r.moved && r.inDatabase);
      toast(total ? 'Moved ' + total + ' photos to Google Drive' : 'Nothing to move'); route();
    });
    const body = !d.granted ? [h('div', {class: 'note', text: 'Save job photos, dump-ticket pictures and customer request photos in your Google Drive instead of Jobfather’s database (which is small on the free plan). Jobfather can only see the files it creates — not the rest of your Drive.'}),
      steps([['In Google Cloud, open ', ext('https://console.cloud.google.com/apis/library/drive.googleapis.com', 'Google Drive API'), ' for the same project as Jobfather’s Google connection and click Enable (free).'], 'Click Connect Google Drive below and allow access.']),
      owner ? (s.google.connected ? h('a', {class: 'btn primary', href: '/oauth/google/start?drive=1', text: 'Connect Google Drive'}) : h('p', {class: 'cell-sub', text: 'Connect Google first (Google Calendar & Gmail card below).'})) : h('p', {class: 'cell-sub', text: 'Ask an owner to set this up.'})]
      : [h('div', {class: 'note', text: d.enabled ? 'New photos are saved in the “Jobfather” folder in Google Drive, one folder per job. If Drive can’t be reached, a photo is kept in Jobfather instead and can be moved later.' : 'Drive is connected. Turn it on to save new photos there.'}),
        props([['In Google Drive', String(d.inDrive)], ['Still in Jobfather', String(d.inDatabase)]]),
        h('div', {class: 'actions'},
          owner ? btn(d.enabled ? 'Turn off (save new photos in Jobfather)' : 'Save photos in Google Drive', () => act(async () => { await api('drive', 'POST', {enabled: !d.enabled}); toast(d.enabled ? 'Drive storage off' : 'Drive storage on'); route(); }), d.enabled ? 'sm ghost' : 'primary') : '',
          owner && d.enabled && d.inDatabase ? btn('Move ' + d.inDatabase + ' existing photo' + (d.inDatabase > 1 ? 's' : '') + ' to Drive', moveAll, 'sm') : '',
          d.folderUrl ? h('a', {class: 'btn sm ghost', href: d.folderUrl, target: '_blank', rel: 'noopener', text: 'Open folder in Drive'}) : ''),
        h('p', {class: 'cell-sub', text: 'Don’t rename or delete files inside the Jobfather folder — Jobfather loads photos from there. Uses your Google account’s storage (15 GB free).'})];
    stack.append(intCard('D', '#1a73e8', 'Google Drive storage', 'Photos and dump tickets saved in your Drive.', statusBadge(d.enabled && d.granted, 'On', 'Off'), ...body));
  } catch (e) { /* card unavailable */ }

  // Google Calendar
  const g = s.google, gBody = [];
  if (!g.connected) {
    const cid = h('input', {autocomplete: 'off', spellcheck: false, placeholder: g.clientIdHint || '…apps.googleusercontent.com'}), sec = h('input', {type: 'password', autocomplete: 'off', placeholder: 'GOCSPX-…'});
    gBody.push(
      steps([
        ['Go to ', ext('https://console.cloud.google.com/projectcreate', 'Google Cloud → New project'), ', name it “Jobfather” and click Create. Use the Google account whose calendar should show the jobs.'],
        ['Open ', ext('https://console.cloud.google.com/apis/library/calendar-json.googleapis.com', 'Google Calendar API'), ' and click Enable. Then open ', ext('https://console.cloud.google.com/apis/library/gmail.googleapis.com', 'Gmail API'), ' and click Enable too (so quotes and invoices can be emailed from this account).'],
        ['Open ', ext('https://console.cloud.google.com/auth/overview', 'Google Auth Platform'), ' → Get started. App name “Jobfather”, your email for support and contact. Audience: Internal if you have Google Workspace, otherwise External.'],
        'If you chose External: on Audience, click Publish app → Confirm. (Left in “Testing”, Google disconnects it every 7 days.) Google will show an “unverified app” screen when you connect — click Advanced → Go to Jobfather. That is expected for a private app.',
        ['Go to Clients → Create client → Web application. Under Authorized redirect URIs add exactly this address, then click Create:', copyRow(g.redirectUri)],
        'Copy the Client ID and Client secret into the boxes below and click Save. Then click Connect Google Calendar.',
      ]),
      simpleForm([h('div', {class: 'row2'}, field('Client ID', cid), field('Client secret', sec))], g.configured ? 'Update keys' : 'Save keys', async () => { await api('integrations/google', 'POST', {clientId: cid.value, clientSecret: sec.value}); toast('Keys saved — now click Connect Google Calendar'); route(); }, g.configured ? '' : 'primary'));
    if (g.configured) gBody.push(h('div', null, h('a', {class: 'btn gold', href: '/oauth/google/start'}, h('span', {text: 'Connect Google Calendar'}))));
  } else {
    gBody.push(h('div', {class: 'note', text: 'Connected' + (g.email ? ' as ' + g.email : '') + '. Every job with a date is added to ' + (g.calendarId === 'primary' ? 'your main Google calendar' : 'the calendar ' + g.calendarId) + ' as soon as it’s saved, and moved, renamed or removed when it changes here. Unscheduling or cancelling a job takes it off the calendar. Make changes in Jobfather — edits made in Google are overwritten next time the job changes.'}));
    gBody.push(g.canEmail ? h('div', {class: 'note', text: 'Email sending is on: quotes and invoices you email go out from ' + (g.email || 'this account') + ' and appear in its Sent folder. Jobfather can only send — it can’t read your mail.'})
      : h('div', {class: 'note warn'}, h('strong', {text: 'Turn on email sending. '}), h('span', {text: 'To email quotes and invoices from ' + (g.email || 'this Google account') + ': in Google Cloud enable the '}), ext('https://console.cloud.google.com/apis/library/gmail.googleapis.com', 'Gmail API'), h('span', {text: ', then click Reconnect and tick “Send email on your behalf”.'}), h('div', null, h('a', {class: 'btn sm gold', href: '/oauth/google/start', text: 'Reconnect Google'}))));
    const cal = h('input', {value: g.calendarId === 'primary' ? '' : g.calendarId, placeholder: 'Main calendar', autocomplete: 'off', spellcheck: false});
    gBody.push(h('details', null, h('summary', {text: 'Use a different Google calendar (optional)'}),
      simpleForm([field('Calendar ID', cal, 'Leave empty for your main calendar. For a separate “Jobs” calendar: in Google Calendar open its Settings → Integrate calendar → copy the Calendar ID.')], 'Save calendar', async () => { await api('integrations/google/options', 'POST', {calendarId: cal.value}); toast('Calendar saved — jobs are being added there'); route(); }, '')));
    const last = g.lastSync;
    gBody.push(h('div', {class: 'note', text: (last ? 'Last sync ' + fmtDateTime(last.at) + (last.error ? ': ' + last.error : '') + '. ' : '') + (g.pending ? g.pending + ' job' + (g.pending === 1 ? '' : 's') + ' waiting — they go automatically within 10 minutes.' : 'Everything is up to date.')}));
    if (g.errors.length) gBody.push(h('div', {class: 'note warn'}, h('strong', {text: 'Needs attention'}), h('ul', null, ...g.errors.map(e => h('li', null, h('a', {href: '#/jobs/' + enc(e.id), text: e.title}), h('span', {text: ': ' + e.error}))))));
    gBody.push(h('div', {class: 'actions'},
      btn('Sync now', () => act(async () => { const r = await api('integrations/google/sync', 'POST', {}); toast(r.error ? r.error : 'Added or updated ' + r.synced + ', removed ' + r.removed + (r.errors ? ' — ' + r.errors + ' need attention' : '')); route(); }), 'primary'),
      g.errors.length ? btn('Retry failed jobs', () => act(async () => { const r = await api('integrations/google/retry', 'POST', {}); toast(r.errors ? r.errors + ' still need attention' : 'All synced'); route(); })) : null,
      btn('Disconnect', () => { if (confirm('Disconnect Google Calendar? Events already in Google stay there.')) act(async () => { await api('integrations/google/disconnect', 'POST', {}); toast('Google Calendar disconnected'); route(); }); }, 'danger')));
  }
  gBody.push(h('details', null, h('summary', {text: 'Apple Calendar, Outlook or view-only sharing (subscribe link)'}),
    steps([['Copy this private calendar link:', copyRow(s.calendar.url)], 'In Apple Calendar: File → New Calendar Subscription. In Outlook: Add calendar → Subscribe from web. In Google: Other calendars → + → From URL.', 'These apps refresh a subscribed calendar on their own schedule (often every few hours), so changes can take a while to show. Read-only.']),
    h('div', null, btn('Create a new link (stops the old one)', () => { if (confirm('Create a new calendar link? Anyone using the old link will stop seeing jobs.')) act(async () => { await api('integrations/calendar/rotate', 'POST', {}); toast('New calendar link created'); route(); }); }, 'sm'))));
  stack.append(intCard('31', '#1a73e8', 'Google Calendar & Gmail', 'Scheduled jobs go on your Google Calendar; quotes and invoices can be emailed from your Gmail.', statusBadge(g.connected, 'Connected', g.configured ? 'Keys saved · not connected' : 'Not connected'), ...gBody));

  // Business phone (replaces Grasshopper)
  if (window.JFComms) stack.append(await window.JFComms.integrationCard());

  // Thumbtack
  stack.append(intCard('T', '#009fd9', 'Thumbtack', 'Lead marketplace.', statusBadge(false, '', 'Not available yet'),
    h('div', {class: 'note', text: 'Thumbtack only offers its lead API to approved software partners, so a direct connection isn’t possible yet. For now, when a Thumbtack lead comes in, add it with Create → Request (takes about 20 seconds). If Thumbtack approves a partner application later, leads can flow in automatically.'})));
  root.append(stack);
};
// Shared helpers for feature modules loaded below (communications).
window.JF = {addressInput, jobLabel, photoGrid, h, icon, ICONS, api, toast, openDrawer, closeDrawer, field, select, btn, card, props, two, initials, pageHead, PAGES, SETTINGS, go, route, fmtDate, fmtDateTime, money, recordForm, emptyState, crumb, simpleForm, copyRow, statusBadge, steps, ext, enc, qs, shortId, clientPicker, badge, act, intCard, dropdown, jobWhen, NAV, me: () => ME, loadMe: () => loadMe(), quoteDrawer, docNo};
await import('/comms.js').catch(e => console.error('Communications module failed to load', e));
const team = await import('/team.js').catch(e => { console.error('Team module failed to load', e); return null; });
await import('/schedule.js').catch(e => console.error('Schedule module failed to load', e));
await import('/dispatch.js').catch(e => console.error('Dispatch module failed to load', e));
await import('/forms.js').catch(e => console.error('Forms module failed to load', e));
await import('/automations.js').catch(e => console.error('Automations module failed to load', e));
await import('/catalog.js').catch(e => console.error('Catalog module failed to load', e));
await import('/insights.js').catch(e => console.error('Insights module failed to load', e));
await import('/marketing.js').catch(e => console.error('Marketing module failed to load', e));
await import('/junk.js').catch(e => console.error('Junk removal module failed to load', e));
await import('/admin.js').catch(e => console.error('Settings module failed to load', e));
await import('/billing.js').catch(e => console.error('Billing module failed to load', e));
await import('/records.js').catch(e => console.error('Records module failed to load', e));
await import('/inbox.js').catch(e => console.error('Inbox module failed to load', e));
await import('/mobile.js').catch(e => console.error('Mobile module failed to load', e));
await loadMe();
// Crew accounts get a field view: their jobs and their time only (the server enforces the same limits).
if (team && team.level(ME) === 'crew') team.setupCrew(NAV);
// Modules switched off in Settings → Features are hidden (the server refuses them too).
const OFF_NAV = {};
const hiddenNav = new Set((ME?.featuresOff || []).flatMap(k => OFF_NAV[k] || []));
for (let i = NAV.length - 1; i >= 0; i--) if (Array.isArray(NAV[i]) && hiddenNav.has(NAV[i][0])) NAV.splice(i, 1);
if (ME?.companyName) { const sm = document.querySelector('.brand-text small'); if (sm) sm.textContent = ME.companyName; document.title = 'Jobfather · ' + ME.companyName; }
buildNav();
window.JFMobile?.init();
addEventListener('hashchange', () => { closeDrawer(); $('#sidebar').classList.remove('open'); $('#scrim').hidden = true; route(); window.scrollTo(0, 0); });
addEventListener('online', () => { if (view.querySelector('.empty strong')?.textContent === 'No connection') { route(); if (!ME) loadMe(); } });
route();

// Installed-app support: cache the app shell for fast, reliable launches, and pick up new versions.
// Phones keep Home Screen apps paused in memory, so whenever the app comes back to the foreground it asks the
// service worker whether a newer version has been deployed. If so it reloads, unless a form is open,
// in which case it offers a Reload button so nothing being typed is lost.
if ('serviceWorker' in navigator) {
  addEventListener('load', () => navigator.serviceWorker.register('/sw.js', {updateViaCache: 'none'}).catch(() => {}));
  let lastCheck = Date.now(), offered = false;
  const checkForUpdate = async () => {
    if (!navigator.onLine || Date.now() - lastCheck < 60000) return;
    lastCheck = Date.now();
    const reg = await navigator.serviceWorker.getRegistration().catch(() => null);
    reg?.update().catch(() => {});
    const sw = navigator.serviceWorker.controller;
    if (!sw) return;
    const changed = await new Promise(resolve => { const ch = new MessageChannel(); ch.port1.onmessage = e => resolve(!!e.data?.changed); sw.postMessage({type: 'check-update'}, [ch.port2]); setTimeout(() => resolve(false), 8000); });
    if (!changed) return;
    const busy = $('#drawer-root').childElementCount > 0 || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '');
    if (!busy) location.reload();
    else if (!offered) { offered = true; toast('A new version of Jobfather is ready.', false, {label: 'Reload', run: () => location.reload()}); }
  };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkForUpdate(); });
  addEventListener('focus', checkForUpdate);
  setInterval(() => { if (document.visibilityState === 'visible') checkForUpdate(); }, 15 * 60000);
}
