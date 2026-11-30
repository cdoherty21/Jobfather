// Money tools: sales tax settings, payments with receipts and refunds, charging a saved card, collecting on site
// (QR code to the client's pay page), progress billing on jobs, automatic-payment status on clients and a
// reconciliation check. Uses window.JF helpers.
const {h, icon, api, toast, openDrawer, field, btn, card, props, PAGES, SETTINGS, route, enc, act, money, fmtDate, emptyState} = window.JF;
const me = () => window.JF.me();
const isOwner = () => me()?.role === 'owner';
const cents = v => Math.round(Number(v) * 100);

/* ---------- Settings → Company → Sales tax ---------- */
const baseCompany = SETTINGS.company;
SETTINGS.company = async root => {
  await baseCompany(root);
  const t = await api('billing/tax');
  const on = h('input', {type: 'checkbox', checked: t.enabled, disabled: !isOwner()});
  const name = h('input', {value: t.name, maxLength: 60, disabled: !isOwner()});
  const rate = h('input', {type: 'number', min: '0', max: '30', step: '0.001', inputMode: 'decimal', value: t.rateBps ? t.rateBps / 100 : '', disabled: !isOwner()});
  const qb = h('input', {value: t.qbTaxCodeId || '', maxLength: 20, placeholder: 'e.g. 3', disabled: !isOwner()});
  const c = card('Sales tax', h('div', {class: 'card-body stack'},
    h('label', {class: 'check-inline'}, on, h('span', {text: 'Charge sales tax on quotes and invoices'})),
    h('div', {class: 'row2'}, field('Name on documents', name), field('Rate (%)', rate, 'Your combined state + local rate, e.g. 8 for Monroe County, NY. Check with your accountant.')),
    field('QuickBooks tax code (optional)', qb, 'The Id of the tax code in QuickBooks. Companies using QuickBooks Automated Sales Tax may see QuickBooks recalculate the tax.'),
    h('p', {class: 'cell-sub', text: 'Each line item can be marked taxable or not, and clients can be marked tax-exempt. Existing quotes and invoices keep their totals; drafts pick up the rate when recalculated or sent.'}),
    isOwner() ? h('div', null, btn('Save sales tax', () => act(async () => { await api('billing/tax', 'POST', {enabled: on.checked, name: name.value, rateBps: Math.round(Number(rate.value || 0) * 100), qbTaxCodeId: qb.value}); toast('Sales tax saved'); await window.JF.loadMe(); route(); }), 'primary')) : h('p', {class: 'cell-sub', text: 'Only an owner can change sales tax.'})));
  c.style.marginTop = '18px'; root.append(c);
};

/* ---------- Invoice: payments with receipts and refunds ---------- */
async function paymentsCard(inv, payments) {
  if (!payments.length) return card('Payments', emptyState('No payments yet', inv.status === 'draft' ? 'Send the invoice to start collecting.' : 'Card payments appear automatically; record cash or checks as they come in.'));
  const list = h('ul', {class: 'list-plain pay-list'}, ...payments.map(p => {
    const method = p.provider === 'stripe' ? 'Card' : p.provider[0].toUpperCase() + p.provider.slice(1);
    const left = p.amount_cents + (p.tip_cents || 0) - (p.refunded_cents || 0);
    return h('li', null, h('div', {class: 'grow'}, h('div', {class: 'cell-main', text: money(p.amount_cents) + ' · ' + method + (p.tip_cents ? ' + ' + money(p.tip_cents) + ' tip' : '')}),
      h('div', {class: 'cell-sub', text: [fmtDate(p.created_at), p.reference, p.refunded_cents ? 'Refunded ' + money(p.refunded_cents) : null].filter(Boolean).join(' · ')})),
      h('a', {class: 'btn sm ghost', href: '/print/receipt/' + enc(p.id), target: '_blank', rel: 'noopener', text: 'Receipt'}),
      isOwner() && left > 0 ? btn('Refund', () => refundDrawer(p, left), 'sm ghost') : '',
      // A cash/check/other payment entered by mistake can be removed; the invoice goes back to unpaid.
      (isOwner() || me()?.access !== 'crew') && p.provider !== 'stripe' && !String(p.id).startsWith('deposit:') && !p.refunded_cents && !p.qb_id ? btn('Remove', () => { if (!confirm('Remove this ' + money(p.amount_cents) + ' payment? Use this when it was recorded by mistake. The invoice will show as unpaid again. Nothing is sent to the client.')) return; act(async () => { const r = await api('payments/' + enc(p.id) + '/delete', 'POST', {}); toast(r.status === 'sent' ? 'Payment removed. The invoice is unpaid.' : 'Payment removed'); route(); }); }, 'sm ghost danger') : '');
  }));
  return card('Payments', list);
}
function refundDrawer(p, left) {
  openDrawer('Refund payment', body => {
    const amt = h('input', {type: 'number', min: '0.01', step: '0.01', max: (left / 100).toFixed(2), required: true, value: (left / 100).toFixed(2)}); h('div', {class: 'money-input'}, amt);
    const why = h('input', {maxLength: 200, placeholder: 'e.g. Item not taken'});
    body.append(h('p', {class: 'muted', text: p.provider === 'stripe' ? 'The money goes back to the client’s card through Stripe (usually 5–10 days).' : 'Records that you gave the money back (' + p.provider + '). No money moves through Jobfather.'}),
      field('Amount', amt, 'Up to ' + money(left)), field('Reason (optional)', why));
    return async () => { await api('payments/' + enc(p.id) + '/refund', 'POST', {amount_cents: cents(amt.value), reason: why.value}); toast('Refund recorded'); route(); };
  }, 'Refund');
}

/* ---------- Invoice side: get paid ---------- */
async function invoiceSide(inv, side) {
  if (!['sent', 'partial'].includes(inv.status)) return;
  const c = await api('customers/' + enc(inv.customer_id)).catch(() => null);
  const balance = inv.total_cents - inv.paid_cents;
  if (balance <= 0) return;
  const actions = [];
  if (c?.autopay) actions.push(btn('Charge ' + (c.autopay_card || 'saved card') + ' ' + money(balance), () => act(async () => { if (!confirm('Charge ' + money(balance) + ' to ' + (c.autopay_card || 'the saved card') + '?')) return; await api('invoices/' + enc(inv.id) + '/charge-card', 'POST', {}); toast('Card charged'); route(); }), 'gold', 'card'));
  actions.push(btn('Collect on site (QR code)', () => collectOnSite(inv, balance), '', 'card'));
  side.append(card('Get paid', h('div', {class: 'card-body stack'}, h('p', {class: 'cell-sub', text: c?.autopay ? 'Automatic payments are on for this client.' : 'Show the client a QR code to pay by card on their own phone.'}), ...actions)));
}
async function collectOnSite(inv, balance) {
  const link = await api('customers/' + enc(inv.customer_id) + '/hub-link', 'POST', {});
  const url = link.url.replace(/\/$/, '') + '/invoices/' + enc(inv.id);
  const {default: qrcode} = await import('/qrcode.js');
  const qr = qrcode(0, 'M'); qr.addData(url); qr.make();
  openDrawer('Collect ' + money(balance), body => {
    const img = h('img', {src: qr.createDataURL(8, 8), alt: 'QR code for the client’s payment page', class: 'qr-big'});
    body.append(h('p', {class: 'muted', text: 'Ask the client to point their phone camera at the code. It opens their secure payment page for this invoice; they pay by card (Apple Pay and Google Pay work where Stripe supports them). The payment appears here automatically.'}), img,
      h('p', {class: 'cell-sub', text: 'Tap to Pay on your phone needs a native app with Stripe Terminal, which a web app can’t use. This QR code gives the same result with no extra cost.'}));
    return async () => { route(); };
  }, 'Done');
}

/* ---------- Job: progress billing ---------- */
async function jobCards(j, main, side) {
  if (!j.quote_id || (me()?.access === 'crew' && me()?.role !== 'owner')) return;
  const invs = await api('invoices?' + new URLSearchParams({job_id: j.id, limit: 20})).catch(() => []);
  const mine = (Array.isArray(invs) ? invs : []).filter(i => i.job_id === j.id && i.status !== 'void');
  const progress = mine.filter(i => i.kind === 'progress'), final = mine.find(i => i.kind !== 'progress');
  const q = await api('quotes/' + enc(j.quote_id)).catch(() => null);
  if (!q || q.status !== 'approved') return;
  const billed = progress.reduce((n, i) => n + i.total_cents, 0);
  const canBill = !final && !['completed', 'cancelled'].includes(j.status) && billed < q.total_cents;
  if (!progress.length && !canBill) return;
  side.append(card('Progress billing', h('div', {class: 'card-body stack'},
    h('p', {class: 'cell-sub', text: 'Bill part of a bigger job before it’s finished. The final invoice subtracts what was already billed.'}),
    progress.length ? h('ul', {class: 'list-plain compact'}, ...progress.map(i => h('li', null, h('a', {href: '#/invoices/' + enc(i.id), text: 'Invoice #' + window.JF.docNo(i) + ' · ' + money(i.total_cents)}), window.JF.badge('invoices', i.status)))) : '',
    h('p', {class: 'cell-sub', text: 'Billed so far ' + money(billed) + ' of ' + money(q.total_cents) + '.'}),
    canBill ? btn('Bill part now', () => progressDrawer(j, q, billed), 'sm', 'invoice') : '')));
}
function progressDrawer(j, q, billed) {
  openDrawer('Bill part of this job', body => {
    const pct = h('input', {type: 'number', min: '1', max: '99', step: '1', value: billed ? '' : '50', required: true});
    const out = h('p', {class: 'cell-sub'});
    const upd = () => { out.textContent = pct.value ? 'Invoice for about ' + money(Math.round(q.total_cents * Number(pct.value) / 100)) + ' (including any sales tax).' : ''; };
    pct.addEventListener('input', upd); upd();
    body.append(field('Percent of the quote to bill now', pct), out);
    return async () => { const r = await api('workflows/progress-invoice', 'POST', {id: j.id, percent_bps: Math.round(Number(pct.value) * 100)}); toast('Progress invoice created'); window.JF.go('invoices/' + enc(r.id)); };
  }, 'Create invoice');
}

/* ---------- Client: automatic payments & tax status ---------- */
async function clientCards(c, main, side) {
  const rows = [];
  if (c.autopay) rows.push(['Automatic payments', h('span', null, h('span', {class: 'badge b-green', text: 'On'}), h('span', {text: ' ' + (c.autopay_card || '')}))]);
  if (me()?.taxOn || c.tax_exempt) rows.push(['Sales tax', c.tax_exempt ? 'Exempt' + (c.tax_exempt_id ? ' · ' + c.tax_exempt_id : '') : 'Taxable']);
  if (!rows.length) return;
  side.append(card('Billing', h('div', {class: 'card-body'}, props(rows)),
    c.autopay ? btn('Stop automatic payments', () => act(async () => { if (!confirm('Stop charging this client’s saved card automatically? The card is forgotten; they can save it again when paying online.')) return; await api('customers/' + enc(c.id) + '/autopay', 'POST', {enabled: false}); toast('Automatic payments stopped'); route(); }), 'sm') : ''));
}

/* ---------- Payments page: check the books ---------- */
const basePayments = PAGES.payments;
PAGES.payments = async (root, id, params) => {
  await basePayments(root, id, params);
  const head = root.querySelector('.page-head .actions');
  if (head) head.append(btn('Check records', reconcileDrawer, 'sm', 'check'));
};
async function reconcileDrawer() {
  const r = await api('billing/reconcile');
  openDrawer('Check money records', body => {
    body.append(r.ok ? h('div', {class: 'note ok', text: 'Everything adds up: invoice totals, payments, deposits, refunds and progress billing agree.'})
      : h('div', {class: 'stack'}, ...r.issues.map(i => h('div', {class: 'note warn'}, h('strong', {text: i.label + ' (' + i.count + ')'}), h('ul', null, ...i.items.slice(0, 8).map(x => h('li', null, x.number || x.invoice_id || x.title ? h('span', {text: (x.number ? 'Invoice #' + x.number : x.title || x.invoice_id) + ' ' + (x.total_cents != null ? money(x.total_cents) : '')}) : h('span', {text: JSON.stringify(x)}))))))),
      props([['Invoiced (sent)', money(r.totals.invoiced)], ['Payments recorded', money(r.totals.paid)], ['Refunded', money(r.totals.refunded)], ['Sales tax invoiced', money(r.totals.tax)]]));
    return async () => {};
  }, 'Close');
}

window.JFBilling = {paymentsCard, invoiceSide, jobCards, clientCards};
void icon;
