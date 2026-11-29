// Junk removal module (optional; Settings → Junk removal): job estimator with load planning and minimum price,
// trucks & maintenance, item weight library, job inventory, dump-ticket photos and estimated vs actual.
const {h, api, toast, openDrawer, field, btn, card, props, pageHead, PAGES, SETTINGS, route, emptyState, enc, act, money} = window.JF;
const me = () => window.JF.me();
const choose = (opts, value) => { const s = h('select', null, ...opts.map(([v, l]) => h('option', {value: v, text: l}))); if (value != null) s.value = value; return s; };
const isManager = () => { const u = me(); return u?.role === 'owner' || u?.access !== 'crew'; };
const isOwner = () => me()?.role === 'owner';
let cached = null;
const settings = async (fresh) => (!fresh && cached) || (cached = await api('junk/settings'));
const dollars = c => c == null ? '' : (c / 100).toFixed(2);
const cents = v => v === '' || v == null ? 0 : Math.round(Number(v) * 100);
const lb = n => n == null ? '—' : Math.round(n).toLocaleString() + ' lb';
const yd = n => n == null ? '—' : (Math.round(n * 10) / 10) + ' cu yd';
const DISPOSITIONS = [['dump', 'Dump'], ['donate', 'Donate'], ['recycle', 'Recycle'], ['resell', 'Resell'], ['keep', 'Client kept']];
const KINDS = [['truck', 'Truck'], ['trailer', 'Trailer'], ['dump_truck', 'Dump truck'], ['other', 'Other']];
const num = (value, step = 'any', min = '0') => h('input', {type: 'number', min, step, value: value ?? '', inputmode: 'decimal'});
const moneyInput = value => { const i = num(dollars(value), '0.01'); h('div', {class: 'money-input'}, i); return i; };
const table = (head, rows) => h('div', {class: 'table-wrap'}, h('table', null, h('thead', null, h('tr', null, ...head.map(([t, c]) => h('th', {class: c || '', text: t})))), h('tbody', null, ...rows)));
const td = (text, cls) => h('td', {class: cls || '', text: text ?? '—'});

/* ---------- Job costing page ---------- */
const legacyEstimator = PAGES.estimator;
PAGES.estimator = async (root, id, params) => {
  const s = await settings(true).catch(() => null);
  if (!s?.enabled || !isManager()) return legacyEstimator(root, id, params);
  const quoteId = params.get('quote');
  const [vehicles, library, sites, forQuote] = await Promise.all([api('junk/vehicles'), api('junk/items'), api('junk/sites').catch(() => []), quoteId ? api('quotes/' + enc(quoteId)).catch(() => null) : null]);
  const active = vehicles.filter(v => v.active);
  const trucks = active.filter(v => v.kind !== 'trailer'), trailers = active.filter(v => v.kind === 'trailer');
  const liveSites = sites.filter(x => x.active);
  root.append(pageHead('Job costing', 'Price a junk removal job: what’s going, how many loads, crew time, travel and dump fees.', h('a', {class: 'btn', href: '#/settings/junk', text: 'Rates, trucks & items'})));
  const items = [];
  const list = h('div', {class: 'stack'});
  const libList = h('datalist', {id: 'junk-lib'}, ...library.map(i => h('option', {value: i.name})));
  const pick = h('input', {list: 'junk-lib', placeholder: library.length ? 'Type an item, e.g. sofa' : 'Item name', maxLength: 100});
  const pickQty = num(1, '1', '1');
  const addItem = () => {
    const name = pick.value.trim(); if (!name) return;
    const lib = library.find(i => i.name.toLowerCase() === name.toLowerCase());
    const ex = items.find(x => x.name.toLowerCase() === name.toLowerCase());
    if (ex) ex.quantity += Number(pickQty.value) || 1;
    else items.push({name: lib?.name || name, quantity: Number(pickQty.value) || 1, weight_lb: lib?.weight_lb ?? 0, volume_cu_yd: lib?.volume_cu_yd ?? 0, surcharge_cents: lib?.surcharge_cents || 0});
    pick.value = ''; pickQty.value = 1; drawItems(); recalc(); pick.focus();
  };
  pick.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addItem(); } });
  const drawItems = () => {
    list.replaceChildren(...items.map((x, i) => {
      const q = num(x.quantity, '1', '1'), w = num(x.weight_lb), v = num(x.volume_cu_yd, '0.05');
      q.oninput = () => { x.quantity = Number(q.value) || 0; recalc(); }; w.oninput = () => { x.weight_lb = Number(w.value) || 0; recalc(); }; v.oninput = () => { x.volume_cu_yd = Number(v.value) || 0; recalc(); };
      return h('div', {class: 'junk-item'}, h('strong', {class: 'grow', text: x.name}), field('Qty', q), field('Each (lb)', w), field('Each (cu yd)', v),
        btn('Remove', () => { items.splice(i, 1); drawItems(); recalc(); }, 'sm'));
    }));
    if (!items.length) list.append(h('p', {class: 'cell-sub', text: 'No items yet. Add items, or enter the total volume and weight below.'}));
  };
  const crew = num(s.defaultCrew, '1'), hours = num(3, '0.25'), wage = moneyInput(s.wageCents);
  const extraVol = num(0, '0.5'), extraWt = num(0, '10');
  const cap = v => v.name + (v.capacity_cu_yd ? ' · ' + v.capacity_cu_yd + ' cu yd' : '');
  const truck = choose([['', trucks.length ? 'No truck chosen' : 'Add trucks in Business → Fleet'], ...trucks.map(v => [v.id, cap(v)])], trucks[0]?.id || '');
  const trailer = choose([['', 'No trailer'], ...trailers.map(v => [v.id, cap(v)])], '');
  const site = choose([['', liveSites.length ? 'Default rates' : 'Default rates (add dumps in Settings → Junk removal)'], ...liveSites.map(x => [x.id, x.name + ' · ' + money(x.rate_per_ton_cents) + '/ton'])], liveSites.find(x => x.is_default)?.id || '');
  const equipChips = (s.equipment || []).map(e => h('label', {class: 'chip-check'}, h('input', {type: 'checkbox', value: e.name}), h('span', {text: e.name + (e.costCents ? ' · ' + money(e.costCents) : '')})));
  const milesJob = num(0, '0.5'), milesDump = num(s.milesToDump, '0.5'), equip = moneyInput(s.equipmentCentsPerJob), margin = num(s.targetMarginPct, '1');
  // Job address → road miles for the loop: home base → job → dump → home base (free map lookup, cached).
  const jobAddr = window.JF.addressInput(forQuote?.property_address || '');
  const routeNote = h('div', {class: 'cell-sub'});
  let backMiles = 0;
  const lookupMiles = async () => {
    const a = jobAddr.value.trim(); if (!a) { routeNote.textContent = ''; backMiles = 0; return; }
    routeNote.textContent = 'Working out the miles…';
    try {
      const t = await api('distance/trip?' + new URLSearchParams({address: a, ...(site.value ? {siteId: site.value} : {})}));
      if (t.homeToJob) milesJob.value = t.homeToJob.miles;
      if (t.jobToDump) milesDump.value = t.jobToDump.miles;
      backMiles = t.dumpToHome?.miles || 0;
      const est = [t.homeToJob, t.jobToDump, t.dumpToHome].some(x => x?.source === 'estimate');
      routeNote.textContent = t.missing.length ? 'Couldn’t work out: ' + t.missing.join(', ') + '. Enter the miles yourself.'
        : 'Home base → job ' + t.homeToJob.miles + ' mi · job → ' + (t.dump?.name || 'dump') + ' ' + t.jobToDump.miles + ' mi · ' + (t.dump?.name || 'dump') + ' → home base ' + t.dumpToHome.miles + ' mi' + (est ? ' (approximate)' : ' (road miles)');
      recalc();
    } catch (e) { routeNote.textContent = e.message; }
  };
  jobAddr.addEventListener('change', lookupMiles);
  margin.max = '90';
  const densityHint = h('div', {class: 'cell-sub'});
  const form = h('div', {class: 'card-body stack'},
    h('h4', {text: 'What’s going'}),
    h('div', {class: 'junk-add'}, field('Item', pick), field('Qty', pickQty), btn('Add', addItem, 'sm')), libList, list,
    h('div', {class: 'row2'}, field('Other volume (cu yd)', extraVol, 'Loose junk, piles, debris'), field('Other weight (lb)', extraWt)), densityHint,
    h('h4', {text: 'Crew & time'}), h('div', {class: 'row2'}, field('Crew size', crew), field('Hours on site', hours)), field('Hourly wage', wage),
    h('h4', {text: 'Trucks, dump & travel'}), h('div', {class: 'row2'}, field('Truck', truck), trailers.length ? field('Trailer', trailer) : ''), liveSites.length ? field('Disposal site', site) : '',
    field('Job address', jobAddr, 'Fills in the miles for home base → job → dump → home base.'), routeNote,
    h('div', {class: 'row2'}, field('Miles home base → job', milesJob), field('Miles job → dump (one way)', milesDump)),
    equipChips.length ? h('div', {class: 'field'}, h('label', {text: 'Equipment needed'}), h('div', {class: 'chip-row'}, ...equipChips)) : '',
    h('div', {class: 'row2'}, field(equipChips.length ? 'Other equipment cost' : 'Equipment for this job', equip, 'Rentals, dumpster, dolly…'), field('Target margin (%)', margin)));
  if (equipChips.length) equip.value = '0.00';
  const result = h('div', {class: 'card-body est-result'}, h('p', {class: 'muted', text: 'Add items or volume to see a price.'}));
  let last = null, timer = null, seq = 0;
  const input = () => ({items, crew: Number(crew.value) || 0, hours: Number(hours.value) || 0, wageCents: cents(wage.value), extraVolume: Number(extraVol.value) || 0, extraWeight: Number(extraWt.value) || 0,
    vehicleIds: [truck.value, trailer.value].filter(Boolean), siteId: site.value || null, equipment: equipChips.map(l => l.querySelector('input')).filter(x => x.checked).map(x => x.value),
    milesToJob: Number(milesJob.value) || 0, milesToDump: Number(milesDump.value) || 0, milesDumpToHome: backMiles, equipmentCents: cents(equip.value), targetMarginPct: Number(margin.value) || 0});
  const recalc = () => { clearTimeout(timer); timer = setTimeout(run, 250); };
  const run = async () => {
    const my = ++seq; let d;
    try { d = await api('junk/estimate', 'POST', input()); } catch (e) { result.replaceChildren(h('p', {class: 'form-error', text: e.message})); return; }
    if (my !== seq) return; last = d; draw(d);
  };
  const row = (l, v, cls) => h('div', null, h('span', {class: 'muted', text: l}), h('span', {class: 'mono ' + (cls || ''), text: v}));
  const draw = d => {
    const r = d.result, hi = d.history;
    densityHint.replaceChildren(...(hi.actualLbPerCuYd ? [h('span', {text: 'Your weighed jobs average ' + hi.actualLbPerCuYd.toLocaleString() + ' lb per cu yd. '}),
      h('a', {href: '#', text: 'Use that for the other volume', onclick: e => { e.preventDefault(); extraWt.value = Math.round((Number(extraVol.value) || 0) * hi.actualLbPerCuYd); recalc(); }})] : []));
    if (!r.volume_cu_yd && !r.weight_lb) { result.replaceChildren(h('p', {class: 'muted', text: 'Add items or volume to see a price.'})); return; }
    const veh = d.input.vehicle;
    const plan = r.trips ? (veh ? r.trips + (r.trips === 1 ? ' load' : ' loads') + ' in ' + veh.name + (r.trips > 1 ? ' (limited by ' + r.limitedBy + ')' : '') : r.trips + ' dump trip — choose a truck to plan loads') : '—';
    result.replaceChildren(
      h('span', {class: 'muted', text: 'Recommended price (' + d.input.targetMarginPct + '% margin)'}), h('div', {class: 'hero mono', text: money(r.priceCents)}),
      row('Minimum profitable price (' + d.rates.minMarginPct + '% margin)', money(r.minimumCents)),
      h('hr'), row('Volume', yd(r.volume_cu_yd)), row('Estimated weight', lb(r.weight_lb)), row('Loads', plan),
      ...(r.trips > 1 ? r.loadPlan.map(p => row('  Load ' + p.trip, yd(p.volume_cu_yd) + ' · ' + lb(p.weight_lb))) : []),
      row('Driving', r.miles + ' mi'), h('hr'),
      row('Labor', money(r.laborCents)), row('Disposal', money(r.disposalCents)), row('Travel & fuel', money(r.travelCents)),
      ...(r.surchargeCents ? [row('Item surcharges (e.g. freon, tires)', money(r.surchargeCents))] : []), row('Overhead & equipment', money(r.otherCents)),
      row('Total cost', money(r.costCents)), row('Profit at recommended price', money(r.profitCents), 'profit-pos'),
      hi.similar ? h('p', {class: 'cell-sub', text: 'Your ' + hi.similar.count + ' similar-sized past job' + (hi.similar.count === 1 ? '' : 's') + ' were invoiced ' + (hi.similar.count === 1 ? money(hi.similar.avgInvoicedCents) : money(hi.similar.minCents) + '–' + money(hi.similar.maxCents) + ' (avg ' + money(hi.similar.avgInvoicedCents) + ')') + '.'}) : '',
      hi.estimateWeightBiasPct != null && Math.abs(hi.estimateWeightBiasPct) >= 10 ? h('p', {class: 'cell-sub', text: 'Heads up: on weighed jobs, actual weight has been ' + Math.abs(hi.estimateWeightBiasPct) + '% ' + (hi.estimateWeightBiasPct > 0 ? 'more' : 'less') + ' than estimated.'}) : '',
      h('p', {class: 'cell-sub', text: 'Weights and volumes are typical values — confirm on site before committing to a price.'}),
      hi.comparables?.length ? h('details', {class: 'comparables'}, h('summary', {text: 'Comparable past jobs (' + hi.comparables.length + ')'}), h('ul', {class: 'list-plain compact'}, ...hi.comparables.map(c => h('li', null, h('a', {href: '#/jobs/' + enc(c.id), text: c.title}), h('span', {class: 'cell-sub', text: ' · ' + yd(c.volume_cu_yd) + (c.actual_lb ? ' · ' + lb(c.actual_lb) : '') + ' · ' + money(c.invoiced_cents) + ' (' + money(c.per_yd_cents) + '/yd)'}))))) : '',
      d.input.equipmentItems?.length ? h('p', {class: 'cell-sub', text: 'Equipment: ' + d.input.equipmentItems.join(', ')}) : '',
      forQuote && forQuote.status === 'draft' ? btn('Apply to quote #' + window.JF.docNo(forQuote), () => applyToQuote(d), 'gold', 'quote') : btn('Create quote from this estimate', () => createQuote(d), 'gold', 'quote'));
  };
  // Adds the estimate to an existing draft quote: one line item, the internal cost, and the saved estimate.
  const applyToQuote = d => act(async () => {
    const r = d.result;
    const lines = await api('quote_line_items?' + new URLSearchParams({quote_id: quoteId, limit: 100}));
    if (lines.length && !confirm('Add the estimate as a new line on quote #' + window.JF.docNo(forQuote) + '? Its existing ' + lines.length + ' line' + (lines.length === 1 ? '' : 's') + ' stay.')) return;
    const parts = r.items.map(x => (x.quantity !== 1 ? x.quantity + ' × ' : '') + x.name);
    await api('quote_line_items', 'POST', {quote_id: quoteId, description: ('Junk removal' + (parts.length ? ': ' + parts.join(', ') : '') + (r.volume_cu_yd ? ' — about ' + yd(r.volume_cu_yd) : '') + '. Includes labor, loading, hauling and disposal.').slice(0, 4000), quantity: 1, unit_price_cents: r.priceCents, position: lines.length});
    await api('quotes/' + enc(quoteId), 'PATCH', {estimated_cost_cents: r.costCents + lines.reduce((n, l) => n + (l.unit_cost_cents || 0) * l.quantity, 0)});
    await api('workflows/quote-recalculate', 'POST', {id: quoteId});
    await api('quotes/' + enc(quoteId) + '/estimate', 'POST', {estimate: d});
    toast('Estimate added to the quote'); window.JF.go('quotes/' + enc(quoteId));
  });
  if (forQuote) root.querySelector('.page-head .sub').textContent = 'Estimating for quote #' + window.JF.docNo(forQuote) + ' · ' + (forQuote.customer_name || '');
  const createQuote = d => {
    const r = d.result;
    const parts = r.items.map(x => (x.quantity !== 1 ? x.quantity + ' × ' : '') + x.name);
    const summary = 'Junk removal' + (parts.length ? ': ' + parts.join(', ') : '') + (r.volume_cu_yd ? ' — about ' + yd(r.volume_cu_yd) : '') + '. Includes labor, loading, hauling and disposal.';
    window.JF.quoteDrawer({summary: summary.slice(0, 4000), priceCents: r.priceCents, costCents: r.costCents, after: qid => api('quotes/' + enc(qid) + '/estimate', 'POST', {estimate: d})});
  };
  for (const el of [crew, hours, wage, extraVol, extraWt, milesJob, milesDump, equip, margin]) el.addEventListener('input', recalc);
  for (const el of [truck, trailer, site]) el.addEventListener('change', recalc);
  for (const c of equipChips) c.addEventListener('change', recalc);
  site.addEventListener('change', () => { if (jobAddr.value.trim()) return lookupMiles(); const x = liveSites.find(y => y.id === site.value); if (x?.miles_from_shop != null) milesDump.value = x.miles_from_shop; });
  if (jobAddr.value.trim()) lookupMiles();
  drawItems(); recalc();
  root.append(h('div', {class: 'grid detail'}, h('div', {class: 'card'}, h('div', {class: 'card-head'}, h('h3', {text: 'Job details'})), form), h('div', {class: 'card'}, h('div', {class: 'card-head'}, h('h3', {text: 'Estimate'})), result)));
};

/* ---------- Settings → Junk removal ---------- */
SETTINGS.junk = async root => {
  const s = await settings(true);
  const owner = isOwner();
  const enabled = h('input', {type: 'checkbox', checked: s.enabled, disabled: !owner});
  enabled.onchange = () => act(async () => { await api('junk/settings', 'POST', {enabled: enabled.checked}); cached = null; toast(enabled.checked ? 'Junk removal tools turned on' : 'Junk removal tools turned off'); route(); });
  root.append(card('Junk removal tools', h('div', {class: 'card-body'}, h('label', {class: 'check-inline'}, enabled, h('span', {text: 'Use the junk removal estimator, truck tracking, inventories and dump tickets'})),
    h('p', {class: 'cell-sub', text: 'Turn this off if you don’t need it — Job costing goes back to the simple calculator and job pages hide these cards. Nothing is deleted.' + (owner ? '' : ' Only an owner can change this.')}))));
  if (!s.enabled) return;
  const f = {disposalCentsPerTon: moneyInput(s.disposalCentsPerTon), minDumpFeeCents: moneyInput(s.minDumpFeeCents), fuelCentsPerMile: moneyInput(s.fuelCentsPerMile), wageCents: moneyInput(s.wageCents),
    overheadCentsPerJob: moneyInput(s.overheadCentsPerJob), equipmentCentsPerJob: moneyInput(s.equipmentCentsPerJob)};
  const crew = num(s.defaultCrew, '1'), miles = num(s.milesToDump, '0.5'), target = num(s.targetMarginPct, '1'), min = num(s.minMarginPct, '1');
  for (const el of [...Object.values(f), crew, miles, target, min]) el.disabled = !owner;
  const rates = h('div', {class: 'card-body stack'},
    h('div', {class: 'row2'}, field('Dump fee per ton', f.disposalCentsPerTon), field('Minimum dump fee per load', f.minDumpFeeCents)),
    h('div', {class: 'row2'}, field('Fuel & wear per mile', f.fuelCentsPerMile, 'Used when a truck has no cost per mile'), field('Usual miles to the dump', miles)),
    h('div', {class: 'row2'}, field('Default hourly wage', f.wageCents), field('Default crew size', crew)),
    h('div', {class: 'row2'}, field('Overhead per job', f.overheadCentsPerJob, 'Insurance, phone, software… spread per job'), field('Usual equipment per job', f.equipmentCentsPerJob)),
    h('div', {class: 'row2'}, field('Target margin (%)', target), field('Minimum margin (%)', min, 'Below this a job isn’t worth taking')),
    owner ? h('div', null, btn('Save rates', () => act(async () => {
      await api('junk/settings', 'POST', {...Object.fromEntries(Object.entries(f).map(([k, el]) => [k, cents(el.value)])), defaultCrew: Number(crew.value), milesToDump: Number(miles.value), targetMarginPct: Number(target.value), minMarginPct: Number(min.value)});
      cached = null; toast('Rates saved');
    }), 'primary')) : h('p', {class: 'cell-sub', text: 'Only an owner can change rates.'}));
  root.append(card('Your rates', rates));
  root.append(await fleetCard());
  root.append(await sitesCard());
  root.append(equipmentCard(s));
  // Item library
  const items = await api('junk/items?all=1');
  const ibox = h('div');
  ibox.append(items.length ? table([['Item'], ['Category', 'hide-sm'], ['Weight', 'num'], ['Volume', 'num'], ['Surcharge', 'num hide-sm'], ['']],
    items.map(i => h('tr', {class: i.active ? '' : 'muted'}, td(i.name + (i.active ? '' : ' (hidden)')), td(i.category || '—', 'hide-sm'), td(lb(i.weight_lb), 'num'), td(yd(i.volume_cu_yd), 'num'), td(i.surcharge_cents ? money(i.surcharge_cents) : '—', 'num hide-sm'),
      h('td', {class: 'num'}, btn('Edit', () => itemForm(i), 'sm')))))
    : emptyState('No items yet', 'Add the things you haul most, with typical weights. Or start from a list of common items and adjust it.'));
  root.append(card('Item weights & volumes', h('div', null, h('p', {class: 'card-body cell-sub', text: 'Typical values used by the estimator. They’re estimates — adjust them to match your dump tickets.'}), ibox),
    btn('Add item', () => itemForm(null), 'sm', 'plus'), ...(items.length ? [] : [btn('Add common items list', () => act(async () => { const r = await api('junk/items/starter', 'POST', {}); toast(r.added + ' items added — edit any that don’t match your loads'); route(); }), 'sm')])));
};
async function sitesCard() {
  const sites = await api('junk/sites');
  const box = sites.length ? table([['Disposal site'], ['Per ton', 'num'], ['Minimum', 'num'], ['Miles', 'num hide-sm'], ['']],
    sites.map(x => h('tr', {class: x.active ? '' : 'muted'}, td(x.name + (x.is_default ? ' (default)' : '') + (x.active ? '' : ' (not used)')), td(money(x.rate_per_ton_cents), 'num'), td(money(x.min_fee_cents), 'num'), td(x.miles_from_shop ?? '—', 'num hide-sm'), h('td', {class: 'num'}, btn('Edit', () => siteForm(x), 'sm')))))
    : emptyState('No disposal sites yet', 'Add the dumps and transfer stations you use, with their rates. The estimator uses the chosen site’s prices.');
  return card('Dumps & transfer stations', box, btn('Add site', () => siteForm(null), 'sm', 'plus'));
}
function siteForm(x) {
  openDrawer(x ? 'Edit disposal site' : 'Add disposal site', body => {
    const name = h('input', {value: x?.name || '', maxLength: 80, required: true}), addr = h('input', {value: x?.address || '', maxLength: 300});
    const rate = moneyInput(x?.rate_per_ton_cents || 0), min = moneyInput(x?.min_fee_cents || 0), miles = num(x?.miles_from_shop ?? '', '0.5');
    const accepts = h('input', {value: x?.accepts || '', maxLength: 300, placeholder: 'e.g. household junk, C&D, no tires'});
    const def = h('input', {type: 'checkbox', checked: !!x?.is_default}), active = h('input', {type: 'checkbox', checked: x ? !!x.active : true});
    body.append(field('Name', name), field('Address', addr), h('div', {class: 'row2'}, field('Rate per ton', rate), field('Minimum fee per load', min)), field('Miles from your home base', miles, 'Leave empty to work it out from the address. Used as the default distance to the dump'), field('What it takes', accepts),
      h('label', {class: 'check-inline'}, def, h('span', {text: 'Use by default'})), h('label', {class: 'check-inline'}, active, h('span', {text: 'In use'})));
    return async () => { await api('junk/sites' + (x ? '/' + x.id : ''), x ? 'PATCH' : 'POST', {name: name.value, address: addr.value, rate_per_ton_cents: cents(rate.value), min_fee_cents: cents(min.value), miles_from_shop: miles.value === '' ? null : Number(miles.value), accepts: accepts.value, is_default: def.checked, active: active.checked}); toast('Saved'); route(); };
  }, 'Save');
}
function equipmentCard(s) {
  const rows = (s.equipment || []).map(e => ({...e}));
  const list = h('div', {class: 'stack'});
  const draw = () => list.replaceChildren(...rows.map((e, i) => { const n = h('input', {value: e.name, maxLength: 60, 'aria-label': 'Equipment name'}), c = moneyInput(e.costCents); n.oninput = () => { e.name = n.value; }; c.oninput = () => { e.costCents = cents(c.value); }; return h('div', {class: 'junk-item'}, field('Equipment', n), field('Cost per job', c), btn('Remove', () => { rows.splice(i, 1); draw(); }, 'sm')); }));
  draw();
  return card('Equipment', h('div', {class: 'card-body stack'}, h('p', {class: 'cell-sub', text: 'Things a job may need (appliance dolly, tarps, demolition tools, a rented dumpster). Pick them in the estimator to add their cost and tell the crew.'}), list,
    isOwner() ? h('div', {class: 'actions'}, btn('Add equipment', () => { rows.push({name: '', costCents: 0}); draw(); }, 'sm', 'plus'), btn('Save equipment', () => act(async () => { await api('junk/settings', 'POST', {equipment: rows.filter(r => r.name.trim())}); cached = null; toast('Equipment saved'); }), 'sm primary')) : ''));
}
async function fleetCard() {
  const vehicles = await api('junk/vehicles');
  const vbox = h('div');
  vbox.append(vehicles.length ? table([['Truck / trailer'], ['Capacity', 'hide-sm'], ['Per mile', 'num hide-sm'], ['Monthly', 'num hide-sm'], ['Maint. (12 mo)', 'num'], ['Next service', 'hide-sm'], ['']],
    vehicles.map(v => h('tr', {class: v.active ? '' : 'muted'}, td(v.name + (v.active ? '' : ' (retired)')), td([v.capacity_cu_yd && v.capacity_cu_yd + ' cu yd', v.capacity_lb && v.capacity_lb.toLocaleString() + ' lb'].filter(Boolean).join(' · ') || '—', 'hide-sm'),
      td(money(v.cost_per_mile_cents), 'num hide-sm'), td(money(v.monthly_fixed_cents), 'num hide-sm'), td(money(v.maintenance_12m_cents), 'num'), td(v.next_due || '—', 'hide-sm'),
      h('td', {class: 'num'}, btn('Service log', () => maintenance(v), 'sm'), btn('Edit', () => vehicleForm(v), 'sm')))))
    : emptyState('No trucks yet', 'Add your trucks and trailers to plan loads and see what each one earns.'));
  return card('Trucks & trailers', vbox, btn('Add truck or trailer', () => vehicleForm(null), 'sm', 'plus'));
}
/* ---------- Business → Fleet ---------- */
PAGES.fleet = async root => {
  root.append(pageHead('Fleet', 'Trucks and trailers, service history and what each one earns.', h('a', {class: 'btn', href: '#/reports?r=vehicles', text: 'Truck profitability report'})));
  const s = await settings(true).catch(() => null);
  if (!s?.enabled) { root.append(card('Fleet', emptyState('Junk removal tools are off', 'Turn them on in Settings → Features to track trucks.'))); return; }
  root.append(await fleetCard());
  const due = (await api('junk/vehicles')).filter(v => v.active && v.next_due);
  if (due.length) { const c = card('Upcoming service', h('ul', {class: 'list-plain'}, ...due.sort((a, b) => a.next_due.localeCompare(b.next_due)).map(v => h('li', null, h('span', {class: 'grow', text: v.name}), h('span', {class: new Date(v.next_due) < new Date() ? 'late' : 'cell-sub', text: (new Date(v.next_due) < new Date() ? 'Overdue · ' : 'Due ') + v.next_due}))))); c.style.marginTop = '18px'; root.append(c); }
};
function vehicleForm(v) {
  openDrawer(v ? 'Edit ' + v.name : 'Add truck or trailer', body => {
    const name = h('input', {value: v?.name || '', maxLength: 80, required: true}), kind = choose(KINDS, v?.kind || 'truck');
    const cap = num(v?.capacity_cu_yd, '0.5'), pay = num(v?.capacity_lb, '50'), cpm = moneyInput(v?.cost_per_mile_cents || 0), fixed = moneyInput(v?.monthly_fixed_cents || 0);
    const notes = h('textarea', {value: v?.notes || '', maxLength: 500}), active = h('input', {type: 'checkbox', checked: v ? !!v.active : true});
    body.append(field('Name', name), field('Type', kind), h('div', {class: 'row2'}, field('Load capacity (cu yd)', cap), field('Payload limit (lb)', pay, 'From the truck’s rating')),
      h('div', {class: 'row2'}, field('Cost per mile', cpm, 'Fuel, tires, wear'), field('Fixed cost per month', fixed, 'Payment, insurance, registration')), field('Notes', notes),
      h('label', {class: 'check-inline'}, active, h('span', {text: 'In service'})));
    return async () => {
      const b = {name: name.value, kind: kind.value, capacity_cu_yd: cap.value || null, capacity_lb: pay.value ? Number(pay.value) : null, cost_per_mile_cents: cents(cpm.value), monthly_fixed_cents: cents(fixed.value), notes: notes.value, active: active.checked};
      await api('junk/vehicles' + (v ? '/' + v.id : ''), v ? 'PATCH' : 'POST', b); toast('Saved'); route();
    };
  }, 'Save');
}
async function maintenance(v) {
  const log = await api('junk/vehicles/' + v.id + '/maintenance');
  openDrawer('Service log — ' + v.name, body => {
    body.append(log.length ? table([['Date'], ['Work'], ['Cost', 'num'], ['Next due', 'hide-sm']], log.map(m => h('tr', null, td(m.date), td(m.description + (m.odometer ? ' · ' + m.odometer.toLocaleString() + ' mi' : '')), td(money(m.cost_cents), 'num'), td(m.next_due_date || '—', 'hide-sm'))))
      : h('p', {class: 'cell-sub', text: 'Nothing logged yet.'}));
    const date = h('input', {type: 'date', value: new Date().toLocaleDateString('en-CA'), required: true}), desc = h('input', {maxLength: 300, required: true, placeholder: 'Oil change, tires, brakes…'});
    const cost = moneyInput(0), odo = num('', '1'), next = h('input', {type: 'date'});
    body.append(h('h4', {text: 'Add service'}), h('div', {class: 'row2'}, field('Date', date), field('Cost', cost)), field('Work done', desc), h('div', {class: 'row2'}, field('Odometer', odo), field('Next service due', next)));
    return async () => { await api('junk/vehicles/' + v.id + '/maintenance', 'POST', {date: date.value, description: desc.value, cost_cents: cents(cost.value), odometer: odo.value ? Number(odo.value) : null, next_due_date: next.value || null}); toast('Service logged'); route(); };
  }, 'Add service');
}
function itemForm(i) {
  openDrawer(i ? 'Edit item' : 'Add item', body => {
    const name = h('input', {value: i?.name || '', maxLength: 100, required: true}), cat = h('input', {value: i?.category || '', maxLength: 40});
    const w = num(i?.weight_lb ?? '', '1'), v = num(i?.volume_cu_yd ?? '', '0.05'), sur = moneyInput(i?.surcharge_cents || 0), active = h('input', {type: 'checkbox', checked: i ? !!i.active : true});
    w.required = true; v.required = true;
    body.append(field('Item', name), field('Category', cat), h('div', {class: 'row2'}, field('Typical weight (lb)', w), field('Typical volume (cu yd)', v)), field('Extra charge per item', sur, 'e.g. freon removal, tire or mattress fees'),
      h('label', {class: 'check-inline'}, active, h('span', {text: 'Show in the estimator'})));
    return async () => { await api('junk/items' + (i ? '/' + i.id : ''), i ? 'PATCH' : 'POST', {name: name.value, category: cat.value, weight_lb: Number(w.value), volume_cu_yd: Number(v.value), surcharge_cents: cents(sur.value), active: active.checked}); toast('Saved'); route(); };
  }, 'Save');
}

/* ---------- Inventory (quote/job) ---------- */
function inventoryEditor(type, id, current) {
  openDrawer('What’s on this job', async body => {
    const library = await api('junk/items').catch(() => []);
    const rows = current.map(x => ({...x}));
    const list = h('div', {class: 'stack'});
    const dl = h('datalist', {id: 'junk-inv-lib'}, ...library.map(i => h('option', {value: i.name})));
    const draw = () => list.replaceChildren(...rows.map((x, i) => {
      const name = h('input', {value: x.name || '', list: 'junk-inv-lib', maxLength: 100, required: true}), q = num(x.quantity ?? 1, '1', '1'), d = choose(DISPOSITIONS, x.disposition || 'dump');
      name.oninput = () => { x.name = name.value; const lib = library.find(l => l.name === name.value); if (lib) { x.weight_lb = lib.weight_lb; x.volume_cu_yd = lib.volume_cu_yd; } };
      q.oninput = () => { x.quantity = Number(q.value); }; d.onchange = () => { x.disposition = d.value; };
      return h('div', {class: 'junk-item'}, field('Item', name), field('Qty', q), field('Where it went', d), btn('Remove', () => { rows.splice(i, 1); draw(); }, 'sm'));
    }));
    draw();
    body.append(dl, list, btn('Add item', () => { rows.push({name: '', quantity: 1, disposition: 'dump'}); draw(); list.lastChild?.querySelector('input')?.focus(); }, 'sm', 'plus'));
    return async () => {
      const items = rows.filter(r => String(r.name || '').trim()).map(r => ({name: r.name.trim(), quantity: r.quantity || 1, weight_lb: r.weight_lb ?? null, volume_cu_yd: r.volume_cu_yd ?? null, disposition: r.disposition || 'dump'}));
      await api('inventory/' + type + '/' + enc(id), 'POST', {items}); toast('Inventory saved'); route();
    };
  }, 'Save');
}
async function inventoryCard(type, id, target, editable) {
  const inv = await api('inventory/' + type + '/' + enc(id));
  const label = Object.fromEntries(DISPOSITIONS);
  const counts = {}; for (const x of inv.items) counts[x.disposition] = (counts[x.disposition] || 0) + x.quantity;
  const body = h('div', {class: 'card-body'},
    inv.items.length ? h('ul', {class: 'list-plain compact'}, ...inv.items.map(x => h('li', null, h('span', {text: (x.quantity !== 1 ? x.quantity + ' × ' : '') + x.name}), type === 'job' && !inv.fromQuote ? h('span', {class: 'cell-sub', text: ' · ' + label[x.disposition]}) : ''))) : h('p', {class: 'cell-sub', text: 'No items listed.'}),
    inv.fromQuote ? h('p', {class: 'cell-sub', text: 'From the quote estimate. Update it with what was actually there.'}) : '',
    type === 'job' && !inv.fromQuote && inv.items.length ? h('p', {class: 'cell-sub', text: Object.entries(counts).map(([k, n]) => n + ' ' + label[k].toLowerCase()).join(' · ')}) : '');
  target.append(card(type === 'job' ? 'Inventory' : 'Estimated inventory', body, editable ? btn(inv.items.length ? 'Update inventory' : 'Add inventory', () => inventoryEditor(type, id, inv.fromQuote ? inv.items.map(x => ({...x, disposition: 'dump'})) : inv.items), 'sm') : ''));
}

/* ---------- Dump tickets ---------- */
async function shrink(file) {
  const bmp = await createImageBitmap(file, {imageOrientation: 'from-image'}).catch(() => null);
  if (!bmp) throw new Error('That file isn’t a photo this browser can read');
  const scale = Math.min(1, 1400 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.72));
  return await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.onerror = rej; fr.readAsDataURL(blob); });
}
function ticketPhoto(expenseId) {
  const input = h('input', {type: 'file', accept: 'image/*', hidden: true});
  input.onchange = () => act(async () => { const f = input.files[0]; input.remove(); if (!f) return; toast('Uploading ticket…'); await api('expenses/' + enc(expenseId) + '/receipt', 'POST', {data: await shrink(f)}); toast('Ticket photo added'); route(); });
  document.body.append(input); input.click();
}
function ticketList(tickets, manager) {
  if (!tickets.length) return h('p', {class: 'cell-sub', text: 'No dump tickets yet. Add the dump fee as a cost (category “Dump / disposal fees”) with the weight from the ticket.'});
  return h('ul', {class: 'list-plain compact'}, ...tickets.map((t, i) => h('li', {class: 'ticket-row'},
    t.has_photo ? h('a', {href: '/api/expenses/' + enc(t.id) + '/receipt', target: '_blank', rel: 'noopener'}, h('img', {class: 'ticket-thumb', src: '/api/expenses/' + enc(t.id) + '/receipt', alt: 'Dump ticket ' + (i + 1), loading: 'lazy'})) : '',
    h('span', {class: 'grow', text: 'Ticket ' + (i + 1) + ' · ' + (t.weight_lb ? lb(t.weight_lb) : 'no weight') + (manager && t.amount_cents != null ? ' · ' + money(t.amount_cents) : '')}),
    btn(t.has_photo ? 'Replace photo' : 'Add photo', () => ticketPhoto(t.id), 'sm'))));
}

/* ---------- Job page (office) ---------- */
async function jobCards(j, main, side) {
  const s = await settings().catch(() => null); if (!s?.enabled) return;
  const [d, vehicles] = await Promise.all([api('jobs/' + enc(j.id) + '/junk'), api('junk/vehicles')]);
  const sites = await api('junk/sites').catch(() => []);
  const use = (v, cur) => v.active || v.id === cur;
  const truck = choose([['', 'Not set'], ...vehicles.filter(v => v.kind !== 'trailer' && use(v, d.vehicleId)).map(v => [v.id, v.name])], d.vehicleId || '');
  const trailer = choose([['', 'No trailer'], ...vehicles.filter(v => v.kind === 'trailer' && use(v, d.trailerId)).map(v => [v.id, v.name])], d.trailerId || '');
  const site = choose([['', 'Not set'], ...sites.filter(x => x.active || x.id === d.siteId).map(x => [x.id, x.name])], d.siteId || '');
  const save = (k, el, label) => { el.onchange = () => act(async () => { await api('jobs/' + enc(j.id) + '/vehicle', 'POST', {[k]: el.value || null}); toast(label + ' saved'); }); };
  save('vehicleId', truck, 'Truck'); save('trailerId', trailer, 'Trailer'); save('siteId', site, 'Disposal site');
  const hasTrailers = vehicles.some(v => v.kind === 'trailer');
  side.append(card('Truck & dump', h('div', {class: 'card-body stack'}, vehicles.length ? field('Truck', truck) : '', hasTrailers ? field('Trailer', trailer) : '', sites.length ? field('Disposal site', site) : '', vehicles.length ? '' : h('p', {class: 'cell-sub'}, h('span', {text: 'Add trucks in '}), h('a', {href: '#/settings/junk', text: 'Settings → Junk removal'}), h('span', {text: ' to track what each one earns.'})))));
  main.append(evaCard(d, true));
  await inventoryCard('job', j.id, main, true);
}
function evaCard(d, manager) {
  const e = d.estimated, a = d.actual;
  const diff = (est, act) => est && act ? h('span', {class: 'mono ' + (act > est * 1.1 ? 'profit-neg' : ''), text: (act >= est ? '+' : '') + Math.round((act - est) / est * 100) + '%'}) : '—';
  const rows = [['Weight', e && lb(e.weight_lb), a.weight_lb ? lb(a.weight_lb) : '—', diff(e?.weight_lb, a.weight_lb)],
    ['Loads / dump tickets', e ? String(e.trips) : null, String(a.dumpTickets), ''],
    ...(manager ? [['Disposal cost', e && money(e.disposalCents), a.disposalCents ? money(a.disposalCents) : '—', diff(e?.disposalCents, a.disposalCents)]] : []),
    ['Crew hours', e ? String(e.crewHours) : null, a.crewHours != null ? String(a.crewHours) : '—', diff(e?.crewHours, a.crewHours)]];
  return card('Estimated vs actual', h('div', null, d.hasEstimate || a.dumpTickets ? table([[''], ['Estimated', 'num'], ['Actual', 'num'], ['Diff', 'num']], rows.map(([l, est, act, df]) => h('tr', null, td(l), td(est || '—', 'num'), td(act, 'num'), h('td', {class: 'num'}, df))))
    : h('p', {class: 'card-body cell-sub', text: 'This job’s quote wasn’t made with the estimator, so there’s nothing to compare yet. Dump tickets still count toward actuals.'}),
    h('div', {class: 'card-body'}, h('h4', {text: 'Dump tickets'}), ticketList(d.tickets, manager))));
}

/* ---------- Crew job page ---------- */
async function crewCards(j, main, side) {
  const s = await settings().catch(() => null); if (!s?.enabled) return;
  const d = await api('jobs/' + enc(j.id) + '/junk');
  side.append(card('Dump tickets', h('div', {class: 'card-body'}, d.vehicleName ? h('p', {class: 'cell-sub', text: 'Truck: ' + d.vehicleName}) : '', ticketList(d.tickets, false),
    h('p', {class: 'cell-sub', text: 'Add the dump fee with “Add cost”, then attach a photo of the ticket here.'}))));
  await inventoryCard('job', j.id, main, true);
}

/* ---------- Quote page ---------- */
async function quoteCard(q, side) {
  if (!q.estimate) return;
  const s = await settings().catch(() => null); if (!s?.enabled) return;
  let e; try { e = JSON.parse(q.estimate); } catch { return; }
  const r = e.result;
  side.append(card('Job estimate', h('div', {class: 'card-body'}, props([['Volume', yd(r.volume_cu_yd)], ['Est. weight', lb(r.weight_lb)], ['Loads', String(r.trips) + (e.input.vehicle ? ' · ' + e.input.vehicle.name : '')],
    ['Crew', e.input.crew + ' × ' + e.input.hours + ' h'], ['Estimated cost', money(r.costCents)], ['Minimum profitable price', money(r.minimumCents)],
    ...(q.total_cents && q.total_cents < r.minimumCents ? [['Warning', h('strong', {class: 'profit-neg', text: 'Quote is below your minimum profitable price'})]] : [])]))));
  await inventoryCard('quote', q.id, side, true);
}

window.JFJunk = {jobCards, crewCards, quoteCard};
