// The complete client record (notes, lifetime numbers, payments, photos), the job description the crew sees, and the
// estimator inside the quote workflow. Uses window.JF helpers.
const {h, api, toast, card, props, PAGES, SETTINGS, route, enc, act, money, fmtDate, btn, field, select} = window.JF;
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
  const contactCard = [...side.children].find(el => el.querySelector?.('.card-head h3')?.textContent === 'Contact information');
  (contactCard ? contactCard.after.bind(contactCard) : side.prepend.bind(side))(card('Notes', h('div', {class: 'card-body stack'}, notes, h('div', {class: 'cell-sub'}, h('span', {text: 'Only your team sees these. '}), saved))));
  const rows = [['Lifetime revenue', h('strong', {class: 'mono', text: money(s.invoiced)})], ['Paid', money(s.paid)], ['Balance', s.balance ? h('strong', {class: 'mono profit-neg', text: money(s.balance)}) : money(0)], ['Jobs completed', String(s.jobs_done)],
    ...(s.averageJobCents != null ? [['Average job', money(s.averageJobCents)]] : []), ...(s.first_job ? [['First job', fmtDate(s.first_job)], ['Last job', fmtDate(s.last_job)]] : []), ...(s.referrals ? [['Clients they referred', String(s.referrals)]] : [])];
  // Replace the older, smaller billing card.
  for (const el of side.querySelectorAll('.card')) if (el.querySelector('.card-head h3')?.textContent === 'Billing' && el.textContent.includes('Lifetime invoiced')) el.remove();
  side.append(card('Lifetime', h('div', {class: 'card-body'}, props(rows))));
  if (s.payments.length) main.append(card('Payments', h('ul', {class: 'list-plain'}, ...s.payments.map(p => h('li', null, h('div', {class: 'grow'}, h('div', {class: 'cell-main', text: money(p.amount_cents) + ' · ' + (p.provider === 'stripe' ? 'Card' : p.provider[0].toUpperCase() + p.provider.slice(1))}), h('div', {class: 'cell-sub', text: [fmtDate(p.created_at), 'Invoice #' + (p.number ?? String(p.invoice_id).slice(0, 6).toUpperCase()), p.refunded_cents ? 'Refunded ' + money(p.refunded_cents) : null].filter(Boolean).join(' · ')})),
    h('a', {class: 'btn sm ghost', href: '/print/receipt/' + enc(p.id), target: '_blank', rel: 'noopener', text: 'Receipt'}))))));
  if (s.photos.length) main.append(card('Photos', h('div', {class: 'photo-strip'}, ...s.photos.map(p => h('a', {href: '#/jobs/' + enc(p.job_id), title: p.title + (p.caption ? ' · ' + p.caption : '')}, h('img', {src: '/api/photos/' + enc(p.id), alt: (p.kind === 'before' ? 'Before' : p.kind === 'after' ? 'After' : 'Photo') + ' · ' + p.title, loading: 'lazy'}))))));
}

/* ---------- Job description & photo sharing ---------- */
async function jobCards(j, main, side) {
  if (isCrew()) return;
  const cp = await api('jobs/' + enc(j.id) + '/request-photos').catch(() => null);
  if (cp?.photos?.length) main.append(card('Photos from the customer', h('div', {class: 'card-body stack'}, window.JF.photoGrid(cp.photos, 'sent with their request'),
    h('a', {class: 'cell-sub', href: '#/requests/' + enc(cp.requestId), text: 'See the original request'}))));
  const photos = await api('jobs/' + enc(j.id) + '/photos').catch(() => []);
  if (Array.isArray(photos) && photos.length) {
    const shared = photos.filter(p => p.shared).length;
    side.append(card('Photos in the client hub', h('div', {class: 'card-body stack'},
      h('p', {class: 'cell-sub', text: shared ? shared + ' of ' + photos.length + ' photos are visible to the client in their hub.' : 'Photos are private until you share them. Shared photos appear in the client’s hub.'}),
      h('div', {class: 'actions'}, shared < photos.length ? btn('Share all with client', () => act(async () => { await api('jobs/' + enc(j.id) + '/share-photos', 'POST', {shared: true}); toast('Photos shared'); route(); }), 'sm') : '',
        shared ? btn('Stop sharing', () => act(async () => { await api('jobs/' + enc(j.id) + '/share-photos', 'POST', {shared: false}); toast('Photos hidden from the client'); route(); }), 'sm ghost') : ''))));
  }
  const ta = h('textarea', {value: j.instructions || '', rows: 3, maxLength: 4000, placeholder: 'What needs to be done: items, access, gate code, parking, who to call on arrival…', 'aria-label': 'Job description'});
  const saved = h('span', {class: 'cell-sub', 'aria-live': 'polite'});
  ta.addEventListener('change', () => act(async () => { await api('jobs/' + enc(j.id), 'PATCH', {instructions: ta.value.trim() || null}); saved.textContent = 'Saved — your crew sees this on their phone'; }));
  main.prepend(card('Job Description', h('div', {class: 'card-body stack'}, ta, saved)));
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

/* ---------- Settings → Company → Online booking ---------- */
const baseCompany = SETTINGS.company;
SETTINGS.company = async root => {
  await baseCompany(root);
  const b = await api('booking'), owner = me()?.role === 'owner';
  const on = h('input', {type: 'checkbox', checked: b.enabled, disabled: !owner});
  const n = (v, min, max) => h('input', {type: 'number', min: String(min), max: String(max), step: '1', value: v, disabled: !owner});
  const slot = n(b.slotMinutes, 30, 480), notice = n(b.noticeHours, 0, 336), ahead = n(b.daysAhead, 1, 60), cap = n(b.capacity, 1, 20);
  const rows = b.services.map(x => ({...x}));
  const list = h('div', {class: 'stack'});
  const draw = () => list.replaceChildren(...rows.map((x, i) => {
    const name = h('input', {value: x.name, maxLength: 80, placeholder: 'e.g. Single item pickup', disabled: !owner}), dur = n(x.durationMinutes, 15, 720);
    const mode = select([['instant', 'Book instantly'], ['estimate', 'Estimate visit first']], x.mode, 'How it’s booked'); mode.disabled = !owner;
    const note = h('input', {value: x.note || '', maxLength: 200, placeholder: 'Shown to the client (optional)', disabled: !owner});
    name.oninput = () => { x.name = name.value; }; dur.oninput = () => { x.durationMinutes = Number(dur.value); }; mode.onchange = () => { x.mode = mode.value; }; note.oninput = () => { x.note = note.value; };
    return h('div', {class: 'junk-item'}, field('Service', name), field('Minutes', dur), field('Booking', mode), field('Note', note), owner ? btn('Remove', () => { rows.splice(i, 1); draw(); }, 'sm') : '');
  }));
  draw();
  const c = card('Online booking', h('div', {class: 'card-body stack'},
    h('label', {class: 'check-inline'}, on, h('span', {text: 'Let clients book from their hub'})),
    h('p', {class: 'cell-sub', text: 'Clients pick an open time within your business hours (Phone → Calls & voicemail). “Book instantly” puts the job on the schedule; “Estimate visit first” books a visit to look and quote. You’re notified either way.'}),
    h('div', {class: 'row2'}, field('Time between start times (minutes)', slot), field('Jobs at the same time', cap, 'How many crews you can send out at once')),
    h('div', {class: 'row2'}, field('Minimum notice (hours)', notice), field('Days ahead shown', ahead)),
    h('div', {class: 'field'}, h('label', {text: 'Bookable services'}), list),
    owner ? h('div', {class: 'actions'}, btn('Add service', () => { rows.push({name: '', durationMinutes: 120, mode: 'instant', note: ''}); draw(); }, 'sm', 'plus'),
      btn('Save booking settings', () => act(async () => { await api('booking', 'POST', {enabled: on.checked, slotMinutes: Number(slot.value), noticeHours: Number(notice.value), daysAhead: Number(ahead.value), capacity: Number(cap.value), services: rows.filter(r => r.name.trim())}); toast('Booking settings saved'); route(); }), 'primary')) : h('p', {class: 'cell-sub', text: 'Only an owner can change booking.'})));
  c.style.marginTop = '18px'; root.append(c);
};

window.JFRecords = {clientCards, jobCards};
void route; void toast; void btn;
