// The complete client record (notes, lifetime numbers, payments, photos), job instructions for the crew, and the
// estimator inside the quote workflow. Uses window.JF helpers.
const {h, api, toast, card, props, PAGES, route, enc, act, money, fmtDate, btn} = window.JF;
const me = () => window.JF.me();
const isCrew = () => me()?.role !== 'owner' && me()?.access === 'crew';
const junkOn = () => !(me()?.featuresOff || []).includes('junk');

/* ---------- Client record ---------- */
async function clientCards(c, main, side) {
  const s = await api('customers/' + enc(c.id) + '/summary');
  // Notes first: what the office needs to know (never shown to the client).
  const notes = h('textarea', {value: s.notes, rows: 3, maxLength: 5000, placeholder: 'Gate code, preferred contact times, what they usually need…', 'aria-label': 'Notes about ' + c.name});
  const saved = h('span', {class: 'cell-sub', 'aria-live': 'polite'});
  notes.addEventListener('change', () => act(async () => { await api('customers/' + enc(c.id) + '/notes', 'POST', {notes: notes.value}); saved.textContent = 'Saved'; setTimeout(() => { saved.textContent = ''; }, 2000); }));
  side.prepend(card('Notes', h('div', {class: 'card-body stack'}, notes, h('div', {class: 'cell-sub'}, h('span', {text: 'Only your team sees these. '}), saved))));
  const rows = [['Lifetime revenue', h('strong', {class: 'mono', text: money(s.invoiced)})], ['Paid', money(s.paid)], ['Balance', s.balance ? h('strong', {class: 'mono profit-neg', text: money(s.balance)}) : money(0)], ['Jobs completed', String(s.jobs_done)],
    ...(s.averageJobCents != null ? [['Average job', money(s.averageJobCents)]] : []), ...(s.first_job ? [['First job', fmtDate(s.first_job)], ['Last job', fmtDate(s.last_job)]] : []), ...(s.referrals ? [['Clients they referred', String(s.referrals)]] : [])];
  // Replace the older, smaller billing card.
  for (const el of side.querySelectorAll('.card')) if (el.querySelector('.card-head h3')?.textContent === 'Billing' && el.textContent.includes('Lifetime invoiced')) el.remove();
  side.append(card('Lifetime', h('div', {class: 'card-body'}, props(rows))));
  if (s.payments.length) main.append(card('Payments', h('ul', {class: 'list-plain'}, ...s.payments.map(p => h('li', null, h('div', {class: 'grow'}, h('div', {class: 'cell-main', text: money(p.amount_cents) + ' · ' + (p.provider === 'stripe' ? 'Card' : p.provider[0].toUpperCase() + p.provider.slice(1))}), h('div', {class: 'cell-sub', text: [fmtDate(p.created_at), 'Invoice #' + (p.number ?? String(p.invoice_id).slice(0, 6).toUpperCase()), p.refunded_cents ? 'Refunded ' + money(p.refunded_cents) : null].filter(Boolean).join(' · ')})),
    h('a', {class: 'btn sm ghost', href: '/print/receipt/' + enc(p.id), target: '_blank', rel: 'noopener', text: 'Receipt'}))))));
  if (s.photos.length) main.append(card('Photos', h('div', {class: 'photo-strip'}, ...s.photos.map(p => h('a', {href: '#/jobs/' + enc(p.job_id), title: p.title + (p.caption ? ' · ' + p.caption : '')}, h('img', {src: '/api/photos/' + enc(p.id), alt: (p.kind === 'before' ? 'Before' : p.kind === 'after' ? 'After' : 'Photo') + ' · ' + p.title, loading: 'lazy'}))))));
}

/* ---------- Job instructions ---------- */
async function jobCards(j, main) {
  if (isCrew()) return;
  const ta = h('textarea', {value: j.instructions || '', rows: 3, maxLength: 4000, placeholder: 'Gate code, where to park, stairs, what stays, who to call on arrival…', 'aria-label': 'Instructions for the crew'});
  const saved = h('span', {class: 'cell-sub', 'aria-live': 'polite'});
  ta.addEventListener('change', () => act(async () => { await api('jobs/' + enc(j.id), 'PATCH', {instructions: ta.value.trim() || null}); saved.textContent = 'Saved — the crew sees this on their phone'; }));
  main.prepend(card('Instructions for the crew', h('div', {class: 'card-body stack'}, ta, saved)));
}

/* ---------- Quotes: estimate with the junk removal estimator ---------- */
const baseQuotes = PAGES.quotes;
PAGES.quotes = async (root, id, params) => {
  await baseQuotes(root, id, params);
  if (isCrew() || !junkOn()) return;
  const head = root.querySelector('.page-head .actions, .detail-head .actions');
  if (!head) return;
  if (!id) { head.prepend(h('a', {class: 'btn', href: '#/estimator', text: 'Estimate a job'})); return; }
  const q = await api('quotes/' + enc(id)).catch(() => null);
  if (q?.status === 'draft') head.prepend(h('a', {class: 'btn', href: '#/estimator?quote=' + enc(id), text: q.estimate ? 'Re-estimate' : 'Estimate with items'}));
};

window.JFRecords = {clientCards, jobCards};
void route; void toast; void btn;
