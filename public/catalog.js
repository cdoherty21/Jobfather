// Products & services catalog, "add from catalog" on quotes/invoices, and custom fields. Uses window.JF helpers.
const {h, icon, api, toast, openDrawer, closeDrawer, field, select, btn, card, props, pageHead, PAGES, SETTINGS, route, emptyState, enc, qs, act, money} = window.JF;
const KIND = {service: 'Service', product: 'Product', package: 'Package'};
const pct = (price, cost) => price > 0 ? Math.round((price - cost) / price * 100) : null;
const markup = (price, cost) => cost > 0 ? Math.round((price - cost) / cost * 100) : null;
const toCents = v => v === '' || v == null ? 0 : Math.round(Number(v) * 100);
async function shrinkImage(file) {
  const bmp = await createImageBitmap(file).catch(() => null); if (!bmp) throw new Error('That file isn’t an image');
  const s = Math.min(1, 600 / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas'); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.8));
  return await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.onerror = rej; fr.readAsDataURL(blob); });
}

/* ---------- Catalog page ---------- */
PAGES.catalog = async (root, id, params) => {
  const all = params.get('all') === '1', q = params.get('q') || '';
  const items = await api('catalog?' + qs({all: all ? 1 : null, q}));
  root.append(pageHead('Products & services', 'Your price list. Pick from it when building quotes and invoices.', btn('New item', () => itemForm(null, items), 'primary', 'plus')));
  const search = h('input', {type: 'search', placeholder: 'Search the catalog', value: q});
  let t; search.oninput = () => { clearTimeout(t); t = setTimeout(() => { location.hash = '#/catalog?' + qs({q: search.value.trim(), all: all ? 1 : null}); }, 300); };
  const toggle = h('label', {class: 'check'}, h('input', {type: 'checkbox', checked: all, onchange: e => { location.hash = '#/catalog?' + qs({q, all: e.target.checked ? 1 : null}); }}), h('span', {text: 'Show inactive'}));
  const box = h('div', {class: 'card'}, h('div', {class: 'toolbar catalog-bar'}, search, toggle));
  if (!items.length) box.append(emptyState(q ? 'Nothing matches' : 'Your catalog is empty', q ? 'Try another search.' : 'Add the services you sell most (truck loads, item fees, labor hours) with their price and your cost.'));
  else {
    const groups = {};
    for (const it of items) (groups[it.category || 'Other'] ??= []).push(it);
    const tbody = h('tbody');
    for (const [cat, list] of Object.entries(groups)) {
      tbody.append(h('tr', {class: 'group-row'}, h('td', {colspan: 6}, h('strong', {text: cat}))));
      for (const it of list) {
        const m = pct(it.price_cents, it.cost_cents);
        tbody.append(h('tr', {class: 'link' + (it.active ? '' : ' muted-row'), tabIndex: 0, onclick: () => itemForm(it, items), onkeydown: e => { if (e.key === 'Enter') itemForm(it, items); }},
          h('td', null, h('div', {class: 'cat-name'}, it.has_image ? h('img', {src: '/api/catalog/' + it.id + '/image', alt: '', width: 36, height: 36, loading: 'lazy'}) : h('span', {class: 'cat-ph'}, icon(it.kind === 'package' ? 'quote' : 'expense')),
            h('div', null, h('div', {class: 'cell-main', text: it.name}), h('div', {class: 'cell-sub', text: [KIND[it.kind], it.addon ? 'Add-on' : null, it.taxable ? 'Taxable' : null, it.active ? null : 'Inactive', it.kind === 'package' ? it.package_items.length + ' items' : null].filter(Boolean).join(' · ')})))),
          h('td', {class: 'hide-sm', text: it.kind === 'package' ? '—' : it.unit}),
          h('td', {class: 'num', text: it.kind === 'package' ? '—' : money(it.price_cents)}),
          h('td', {class: 'num hide-sm', text: it.kind === 'package' ? '—' : money(it.cost_cents)}),
          h('td', {class: 'num hide-sm', text: m == null || it.kind === 'package' ? '—' : m + '%'}), h('td', {class: 'num'}, btn('Edit', e => { e.stopPropagation(); itemForm(it, items); }, 'sm ghost'))));
      }
    }
    box.append(h('div', {class: 'table-wrap'}, h('table', null, h('thead', null, h('tr', null, h('th', {text: 'Item'}), h('th', {class: 'hide-sm', text: 'Unit'}), h('th', {class: 'num', text: 'Price'}), h('th', {class: 'num hide-sm', text: 'Your cost'}), h('th', {class: 'num hide-sm', text: 'Margin'}), h('th'))), tbody)));
  }
  root.append(box, h('p', {class: 'cell-sub', text: 'Sales tax: the Taxable flag is recorded for reporting, but tax isn’t added to quotes or invoices yet.'}));
};
function itemForm(it, all) {
  openDrawer(it ? 'Edit ' + it.name : 'New catalog item', body => {
    const kind = select(Object.entries(KIND), it?.kind || 'service', 'Type');
    const name = h('input', {required: true, maxLength: 120, value: it?.name || ''}), desc = h('textarea', {maxLength: 2000, value: it?.description || '', placeholder: 'Shown on quotes and invoices'});
    const cats = [...new Set(all.map(x => x.category).filter(Boolean))], units = [...new Set(['each', 'hour', 'load', 'cu yd', 'item', 'trip', ...all.map(x => x.unit)])];
    const cat = h('input', {list: 'cat-opts', maxLength: 60, value: it?.category || '', placeholder: 'e.g. Loads, Fees, Labor'}), unit = h('input', {list: 'unit-opts', maxLength: 20, value: it?.unit || 'each'});
    const price = h('input', {type: 'number', min: '0', step: '0.01', value: it ? (it.price_cents / 100).toFixed(2) : ''}), cost = h('input', {type: 'number', min: '0', step: '0.01', value: it ? (it.cost_cents / 100).toFixed(2) : ''});
    const mk = h('input', {type: 'number', min: '0', step: '1', placeholder: 'e.g. 150'}), info = h('div', {class: 'hint'});
    const upd = () => { const p = toCents(price.value), c = toCents(cost.value); info.textContent = p ? 'Profit ' + money(p - c) + ' per ' + (unit.value || 'each') + (pct(p, c) != null ? ' · margin ' + pct(p, c) + '%' : '') + (markup(p, c) != null ? ' · markup ' + markup(p, c) + '%' : '') : ''; };
    mk.oninput = () => { const c = toCents(cost.value); if (c && mk.value !== '') { price.value = (c * (1 + Number(mk.value) / 100) / 100).toFixed(2); upd(); } };
    price.oninput = cost.oninput = unit.oninput = upd; upd();
    const taxable = h('input', {type: 'checkbox', checked: !!it?.taxable}), addon = h('input', {type: 'checkbox', checked: !!it?.addon}), active = h('input', {type: 'checkbox', checked: it ? !!it.active : true});
    const pkgRows = h('div', {class: 'pkg-rows'});
    const addPkgRow = p => { const s = select(all.filter(x => x.kind !== 'package' && x.id !== it?.id).map(x => [x.id, x.name + ' (' + money(x.price_cents) + ')']), p?.item_id, 'Item'), qn = h('input', {type: 'number', min: '0.01', step: 'any', value: p?.quantity ?? 1}); const row = h('div', {class: 'pkg-row'}, s, qn, h('button', {class: 'icon-btn', type: 'button', 'aria-label': 'Remove', onclick: () => row.remove()}, icon('x'))); row._get = () => ({item_id: s.value, quantity: Number(qn.value)}); pkgRows.append(row); };
    (it?.package_items || []).forEach(addPkgRow); if (!it?.package_items?.length) addPkgRow();
    const pricing = h('div', null, h('div', {class: 'row2'}, field('Price to client ($)', price), field('Your cost ($)', cost, 'Labor, disposal, materials — used for margins')), h('div', {class: 'row2'}, field('Unit', unit), field('Or set price from markup (%)', mk)), info);
    const pkg = h('div', null, h('p', {class: 'muted', text: 'A package adds several items to a quote at once, each at its own price.'}), pkgRows, btn('Add item', () => addPkgRow(), 'sm ghost', 'plus'));
    const img = h('input', {type: 'file', accept: 'image/*'});
    const sync = () => { pricing.hidden = kind.value === 'package'; pkg.hidden = kind.value !== 'package'; }; kind.onchange = sync; sync();
    body.append(h('datalist', {id: 'cat-opts'}, ...cats.map(c => h('option', {value: c}))), h('datalist', {id: 'unit-opts'}, ...units.map(u => h('option', {value: u}))),
      field('Type', kind), field('Name', name), field('Description (optional)', desc), field('Category', cat), pricing, pkg,
      h('label', {class: 'field check'}, addon, h('span', {text: 'Usually an add-on (comes in as optional on quotes)'})),
      h('label', {class: 'field check'}, taxable, h('span', {text: 'Taxable'})),
      h('label', {class: 'field check'}, active, h('span', {text: 'Active (shows when building quotes)'})),
      field(it?.has_image ? 'Replace picture (optional)' : 'Picture (optional)', img));
    if (it?.has_image) body.append(btn('Remove picture', () => act(async () => { await api('catalog/' + it.id + '/image', 'POST', {data: null}); toast('Picture removed'); closeDrawer(); route(); }), 'sm ghost'));
    return async () => {
      const b = {kind: kind.value, name: name.value.trim(), description: desc.value.trim(), category: cat.value.trim(), unit: unit.value.trim(), price_cents: toCents(price.value), cost_cents: toCents(cost.value), taxable: taxable.checked, addon: addon.checked, active: active.checked,
        package_items: kind.value === 'package' ? [...pkgRows.children].map(r => r._get()).filter(x => x.item_id) : null};
      const r = it ? (await api('catalog/' + it.id, 'PATCH', b), {id: it.id}) : await api('catalog', 'POST', b);
      if (img.files[0]) await api('catalog/' + r.id + '/image', 'POST', {data: await shrinkImage(img.files[0])});
      toast('Saved'); route();
    };
  }, 'Save');
}

/* ---------- Add from catalog (quotes and invoices) ---------- */
export function addFromCatalog(target, id) {
  openDrawer('Add from catalog', async body => {
    const items = await api('catalog');
    if (!items.length) { body.append(emptyState('Your catalog is empty', 'Add services under Products & services first.'), h('a', {class: 'btn', href: '#/catalog', text: 'Open Products & services'})); return async () => {}; }
    const search = h('input', {type: 'search', placeholder: 'Search…', 'aria-label': 'Search the catalog'}), qty = h('input', {type: 'number', min: '0.01', step: 'any', value: 1});
    let chosen = null;
    const list = h('div', {class: 'pick-list', role: 'listbox'});
    const draw = () => { const q = search.value.trim().toLowerCase(); list.replaceChildren(...items.filter(i => !q || (i.name + ' ' + (i.category || '')).toLowerCase().includes(q)).map(i => h('button', {type: 'button', role: 'option', class: 'pick' + (chosen?.id === i.id ? ' on' : ''), 'aria-selected': chosen?.id === i.id, onclick: () => { chosen = i; draw(); }},
      h('span', null, h('span', {class: 'cell-main', text: i.name}), h('span', {class: 'cell-sub', text: [i.category, i.kind === 'package' ? 'Package · ' + i.package_items.length + ' items' : i.unit, i.addon ? 'add-on' : null].filter(Boolean).join(' · ')})), h('span', {class: 'mono', text: i.kind === 'package' ? '' : money(i.price_cents)})))); };
    search.oninput = draw; draw();
    body.append(search, list, field('Quantity', qty));
    return async () => {
      if (!chosen) throw new Error('Choose an item');
      const r = await api('catalog/add-lines', 'POST', {[target + '_id']: id, item_id: chosen.id, quantity: Number(qty.value)});
      toast(r.added === 1 ? 'Added ' + chosen.name : 'Added ' + r.added + ' lines'); route();
    };
  }, 'Add');
}
export async function quoteCostRow(q) {
  const c = await api('quotes/' + enc(q.id) + '/catalog-cost');
  if (!c.lines || c.costCents === 0 && c.linesWithoutCost === c.lines) return null;
  const use = c.costCents !== q.estimated_cost_cents ? btn('Use as estimated cost', () => act(async () => { await api('quotes/' + enc(q.id), 'PATCH', {estimated_cost_cents: c.costCents}); toast('Estimated cost updated'); route(); }), 'sm') : null;
  return h('div', {class: 'catalog-cost'}, h('div', {class: 'cell-sub', text: 'Catalog cost of these items: ' + money(c.costCents) + (c.linesWithoutCost ? ' (' + c.linesWithoutCost + ' line' + (c.linesWithoutCost === 1 ? '' : 's') + ' without a known cost)' : '')}), use);
}

/* ---------- Custom fields ---------- */
const ENT = {customer: 'Clients', job: 'Jobs', quote: 'Quotes', invoice: 'Invoices'};
const FTYPES = [['text', 'Text'], ['number', 'Number'], ['date', 'Date'], ['select', 'Pick one from a list'], ['checkbox', 'Yes / no']];
SETTINGS.fields = async root => {
  const fields = await api('custom-fields');
  for (const [e, label] of Object.entries(ENT)) {
    const list = fields.filter(f => f.entity === e);
    const c = card(label, list.length ? h('ul', {class: 'list-plain'}, ...list.map(f => h('li', null, h('div', null, h('div', {class: 'cell-main', text: f.label + (f.active ? '' : ' (off)')}), h('div', {class: 'cell-sub', text: FTYPES.find(t => t[0] === f.type)[1] + (f.options ? ': ' + f.options.join(', ') : '') + (f.crew_visible ? ' · crew can see' : '')})), btn('Edit', () => fieldForm(e, f), 'sm ghost'))))
      : h('div', {class: 'card-body'}, h('p', {class: 'cell-sub', text: 'No custom fields on ' + label.toLowerCase() + ' yet.'})), btn('Add field', () => fieldForm(e, null), 'sm', 'plus'));
    c.style.marginBottom = '16px'; root.append(c);
  }
};
function fieldForm(entity, f) {
  openDrawer((f ? 'Edit' : 'New') + ' field on ' + ENT[entity].toLowerCase(), body => {
    const label = h('input', {required: true, maxLength: 80, value: f?.label || '', placeholder: entity === 'job' ? 'e.g. Gate code' : entity === 'customer' ? 'e.g. Referred by' : ''});
    const type = select(FTYPES, f?.type || 'text', 'Type'), opts = h('input', {value: (f?.options || []).join(', '), placeholder: 'Choices, separated by commas'});
    const crew = h('input', {type: 'checkbox', checked: !!f?.crew_visible}), on = h('input', {type: 'checkbox', checked: f ? !!f.active : true});
    const optWrap = field('Choices', opts); const sync = () => { optWrap.hidden = type.value !== 'select'; }; type.onchange = sync; sync();
    body.append(field('Label', label), field('Type', type), optWrap, entity === 'job' ? h('label', {class: 'field check'}, crew, h('span', {text: 'Crew can see it in their app'})) : '', h('label', {class: 'field check'}, on, h('span', {text: 'Active'})),
      f ? h('p', {class: 'cell-sub', text: 'Turning a field off hides it; values already entered are kept.'}) : '');
    return async () => { const b = {entity, label: label.value.trim(), type: type.value, options: opts.value.split(',').map(s => s.trim()).filter(Boolean), crew_visible: crew.checked, active: on.checked}; if (f) await api('custom-fields/' + f.id, 'PATCH', b); else await api('custom-fields', 'POST', b); toast('Field saved'); route(); };
  }, 'Save');
}
const show = f => f.value == null ? '—' : f.type === 'checkbox' ? 'Yes' : f.type === 'date' ? new Date(f.value + 'T12:00').toLocaleDateString() : f.value;
export async function fieldsCard(entity, id, container, {readOnly = false} = {}) {
  const vals = await api('custom-values/' + entity + '/' + enc(id)).catch(() => []);
  if (!vals.length) return;
  const c = card('Details', h('div', {class: 'card-body'}, props(vals.map(f => [f.label, show(f)]))), readOnly ? null : btn('Edit', () => editValues(entity, id, vals), 'sm', 'edit'));
  container.append(c);
}
function editValues(entity, id, vals) {
  openDrawer('Edit details', body => {
    const inputs = {};
    for (const f of vals) {
      let c;
      if (f.type === 'checkbox') { c = h('input', {type: 'checkbox', checked: f.value === 'true'}); inputs[f.id] = () => c.checked; body.append(h('label', {class: 'field check'}, c, h('span', {text: f.label}))); continue; }
      if (f.type === 'select') c = select(f.options.map(o => [o, o]), f.value, 'Choose…');
      else c = h('input', {type: f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text', step: f.type === 'number' ? 'any' : null, value: f.value ?? '', maxLength: 1000});
      inputs[f.id] = () => c.value; body.append(field(f.label, c));
    }
    return async () => { await api('custom-values/' + entity + '/' + enc(id), 'POST', {values: Object.fromEntries(Object.entries(inputs).map(([k, g]) => [k, g()]))}); toast('Saved'); route(); };
  }, 'Save');
}
window.JFCatalog = {addFromCatalog, quoteCostRow, fieldsCard};
