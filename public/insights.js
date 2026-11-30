// Home dashboard (command center + daily briefing) and the Reports & insights page. Uses window.JF helpers.
const {h, icon, api, toast, openDrawer, field, btn, card, pageHead, PAGES, go, route, emptyState, enc, qs, act, money, badge, recordForm} = window.JF;
const me = () => window.JF.me();
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
const short = c => c == null ? '—' : new Intl.NumberFormat('en-US', {style: 'currency', currency: 'USD', maximumFractionDigits: 0}).format(c / 100);
const change = (a, b) => { if (!b) return a ? 'new' : null; const p = Math.round((a - b) / b * 100); return (p >= 0 ? '▲ ' : '▼ ') + Math.abs(p) + '%'; };

/* ---------- Home: today's operations ---------- */
const legacyHome = PAGES[''];
const SKIP_ACTIONS = new Set(['overdue', 'not_invoiced']); // shown as tiles above
PAGES[''] = async root => {
  const u = me();
  if (u && u.role !== 'owner' && u.access === 'crew') return legacyHome(root);
  const now = new Date(), day0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()), day1 = new Date(day0.getTime() + 86400000);
  const [d, jobs, tasks] = await Promise.all([api('insights/dashboard?' + qs({tz: TZ})), api('jobs?' + qs({visits: 1, scheduled_start_from: day0.toISOString(), scheduled_start_to: day1.toISOString(), limit: 50})), api('tasks').catch(() => [])]);
  const hr = now.getHours();
  const create = (t, label, ic) => btn(label, () => recordForm(t, null, {}, id => go(({customers: 'clients'}[t] || t) + '/' + enc(id))), 'sm', ic);
  root.append(pageHead(hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening', now.toLocaleDateString(undefined, {weekday: 'long', month: 'long', day: 'numeric'}),
    create('requests', 'Request', 'inbox'), create('quotes', 'Quote', 'quote'), create('jobs', 'Job', 'truck'), create('invoices', 'Invoice', 'invoice')));
  // What needs doing, in order of urgency.
  const tile = (label, count, sub, href, urgent) => h('a', {class: 'tile' + (count ? (urgent ? ' hot' : ' on') : ''), href}, h('strong', {class: 'mono', text: String(count)}), h('span', {text: label}), sub ? h('small', {text: sub}) : '');
  const ib = d.inbox;
  root.append(h('div', {class: 'tiles'},
    ...(ib ? [tile('Missed calls & voicemails', ib.missed + ib.voicemails, ib.voicemails ? ib.voicemails + ' voicemail' + (ib.voicemails === 1 ? '' : 's') : '', '#/comms?view=calls', true), tile('Unread conversations', ib.unread, '', '#/comms', true)] : []),
    ...(d.emailsUnread ? [tile('Client emails', d.emailsUnread, 'Unread replies', '#/comms?view=email', true)] : []),
    tile('New requests', d.newRequests, '', '#/requests?status=new', true),
    tile('Quotes awaiting approval', d.pendingQuotes.count, d.pendingQuotes.count ? short(d.pendingQuotes.cents) : '', '#/quotes?status=sent'),
    tile('Ready to invoice', d.readyToInvoice.count, d.readyToInvoice.count ? short(d.readyToInvoice.cents) : '', '#/invoices?view=uninvoiced'),
    tile('Overdue invoices', d.overdue.count, d.overdue.count ? short(d.overdue.cents) : '', '#/reports?r=aging', true)));
  // Today's jobs
  const today = jobs.filter(j => j.status !== 'cancelled').sort((a, b) => String(a.scheduled_start).localeCompare(String(b.scheduled_start)));
  const when = j => j.all_day ? 'All day' : new Date(j.scheduled_start).toLocaleTimeString(undefined, {hour: 'numeric', minute: '2-digit'});
  const maps = a => 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(a);
  const jobList = today.length ? h('ul', {class: 'list-plain today-jobs'}, ...today.map(j => h('li', null,
    h('span', {class: 'when mono', text: when(j)}),
    h('a', {class: 'grow', href: '#/jobs/' + enc(j.id)}, h('div', {class: 'cell-main', text: window.JF.jobLabel(j)}), h('div', {class: 'cell-sub', text: [null, j.property_address, j.crew_names ? 'Crew: ' + j.crew_names : 'No crew assigned'].filter(Boolean).join(' · ')})),
    badge('jobs', j.status),
    j.property_address ? h('a', {class: 'icon-btn', href: maps(j.property_address), target: '_blank', rel: 'noopener', 'aria-label': 'Directions to ' + j.property_address, title: 'Directions'}, icon('pin')) : '')))
    : emptyState('No jobs today', 'Nothing is scheduled for today.', h('a', {class: 'btn sm', href: '#/schedule', text: 'Open the schedule'}));
  // Needs attention + tasks
  const actions = d.actions.filter(a => !SKIP_ACTIONS.has(a.kind));
  const openTasks = (Array.isArray(tasks) ? tasks : []).slice(0, 6);
  const taskList = openTasks.length ? h('ul', {class: 'list-plain task-mini'}, ...openTasks.map(t => {
    const box = h('input', {type: 'checkbox', 'aria-label': 'Mark done: ' + t.title});
    box.onchange = () => act(async () => { await api('tasks/' + t.id, 'PATCH', {status: 'done'}); toast('Task done'); route(); });
    const late = t.due_at && new Date(t.due_at) < now;
    return h('li', null, h('label', {class: 'check-inline grow'}, box, h('span', null, t.link ? h('a', {href: t.link, text: t.title}) : t.title, t.due_at ? h('small', {class: late ? 'late' : 'cell-sub', text: ' · ' + (late ? 'overdue' : 'due ' + new Date(t.due_at).toLocaleDateString(undefined, {month: 'short', day: 'numeric'}))}) : '')));
  })) : h('p', {class: 'card-body cell-sub', text: 'No open tasks.'});
  const side = h('div', {class: 'stack'},
    actions.length ? card('Needs attention', h('ul', {class: 'list-plain actions-list'}, ...actions.map(a => h('li', {class: a.urgent ? 'urgent' : ''}, h('a', {href: a.link}, h('span', {class: 'count-pill', text: String(a.count)}), h('span', {text: a.label})))))) : '',
    card('Tasks', taskList, h('a', {class: 'btn sm', href: '#/tasks', text: 'All tasks'})));
  const grid = h('div', {class: 'grid detail home-grid'}, card('Today’s jobs · ' + today.length, jobList, h('a', {class: 'btn sm', href: '#/schedule', text: 'Schedule'})), side);
  root.append(grid);
  // This month
  const gp = d.grossProfit, m = d.revenue.month, g = d.goal, pct = g ? Math.min(100, Math.round(m.cents / g * 100)) : null;
  const ch = change(m.cents, m.prevCents);
  const stat = (label, value, sub) => h('div', {class: 'stat'}, h('span', {text: label}), h('strong', {class: 'mono', text: value}), sub ? h('small', {text: sub}) : '');
  const month = card('This month', h('div', {class: 'card-body'}, h('div', {class: 'stats'},
    stat('Invoiced', short(m.cents), ch ? ch + ' vs last month' : ''), stat('Collected', short(d.cash.month.cents), ''),
    stat('Gross profit', gp.profitCents == null ? '—' : short(gp.profitCents), gp.profitCents == null ? 'Add job costs to see profit' : (gp.marginPct != null ? gp.marginPct + '% margin' : '') + (gp.jobsWithCosts < gp.jobs ? ' · ' + gp.jobsWithCosts + ' of ' + gp.jobs + ' jobs costed' : '')),
    stat('Outstanding', short(d.outstanding.cents), d.outstanding.count + ' unpaid')),
    g ? h('div', {class: 'goal'}, h('div', {class: 'goal-row'}, h('span', {class: 'cell-sub', text: 'Goal ' + short(g) + (d.projection != null ? ' · on pace for ' + short(d.projection) : '')}), h('span', {class: 'cell-sub', text: pct + '%'})), (() => { const b = h('div', {class: 'progress'}, h('span')); b.firstChild.style.width = pct + '%'; return b; })()) : ''),
    h('a', {class: 'btn sm', href: '#/business', text: 'Business'}), me()?.role === 'owner' ? btn(g ? 'Goal' : 'Set goal', () => goalForm(g), 'sm') : '');
  month.style.marginTop = '18px'; root.append(month);
};

function goalForm(g) {
  openDrawer('Monthly revenue goal', body => {
    const v = h('input', {type: 'number', min: '0', step: '100', value: g ? g / 100 : ''});
    body.append(field('Goal per month ($ invoiced)', v, 'Leave empty to remove the goal.'));
    return async () => { await api('insights/goals', 'POST', {monthlyRevenueCents: v.value === '' ? null : Math.round(Number(v.value) * 100)}); toast('Goal saved'); route(); };
  }, 'Save');
}

/* ---------- Reports ---------- */
const pad = n => String(n).padStart(2, '0');
const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
function presetRange(p) {
  const n = new Date(), y = n.getFullYear(), m = n.getMonth();
  const r = {this_month: [new Date(y, m, 1), new Date(y, m + 1, 1)], last_month: [new Date(y, m - 1, 1), new Date(y, m, 1)], this_quarter: [new Date(y, Math.floor(m / 3) * 3, 1), new Date(y, Math.floor(m / 3) * 3 + 3, 1)],
    this_year: [new Date(y, 0, 1), new Date(y + 1, 0, 1)], last_year: [new Date(y - 1, 0, 1), new Date(y, 0, 1)], last_12: [new Date(y, m - 11, 1), new Date(y, m + 1, 1)]}[p];
  return r || r;
}
const PRESETS = [['this_month', 'This month'], ['last_month', 'Last month'], ['this_quarter', 'This quarter'], ['this_year', 'This year'], ['last_year', 'Last year'], ['last_12', 'Last 12 months'], ['custom', 'Custom…']];
const fmt = (v, type) => v == null || v === '' ? '—' : type === 'money' ? '$' + Number(v).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2}) : type === 'pct' ? v + '%' : String(v);
PAGES.reports = async (root, id, params) => {
  const list = await api('reports');
  const name = list[params.get('r')] ? params.get('r') : 'revenue';
  const preset = params.get('p') || (name === 'revenue' ? 'last_12' : 'this_month');
  let from, to;
  if (preset === 'custom' && params.get('from') && params.get('to')) { from = new Date(params.get('from') + 'T00:00'); to = new Date(params.get('to') + 'T00:00'); to.setDate(to.getDate() + 1); }
  else [from, to] = presetRange(preset === 'custom' ? 'this_month' : preset);
  const link = o => '#/reports?' + qs({r: name, p: preset, from: params.get('from'), to: params.get('to'), ...o});
  const query = qs({from: from.toISOString(), to: to.toISOString(), tz: TZ});
  const r = await api('reports/' + name + '?' + query);
  root.append(pageHead('Reports & insights', 'Numbers straight from your jobs, invoices, payments and timesheets.', h('a', {class: 'btn', href: '/api/reports/' + name + '.csv?' + query, download: ''}, h('span', {text: 'Export CSV'}))));
  const nav = h('nav', {class: 'report-nav', 'aria-label': 'Reports'}, ...Object.entries(list).map(([k, l]) => h('a', {href: '#/reports?' + qs({r: k, p: preset === 'custom' ? null : preset}), class: k === name ? 'on' : '', text: l})));
  const sel = window.JF.select(PRESETS, preset, 'Period'); sel.onchange = () => { location.hash = link({p: sel.value}); };
  const f = h('input', {type: 'date', value: ymd(from)}), t = h('input', {type: 'date', value: ymd(new Date(to - 86400000))});
  const custom = h('span', {class: 'custom-range', hidden: preset !== 'custom'}, f, h('span', {text: 'to'}), t, btn('Apply', () => { location.hash = link({p: 'custom', from: f.value, to: t.value}); }, 'sm'));
  sel.addEventListener('change', () => { custom.hidden = sel.value !== 'custom'; });
  const bar = h('div', {class: 'toolbar report-bar'}, h('strong', {text: r.title}), name === 'aging' ? h('span', {class: 'cell-sub', text: 'As of today'}) : h('span', {class: 'report-range'}, sel, custom));
  const box = h('div', {class: 'card'}, bar);
  if (!r.rows.length) box.append(emptyState('No data for this period', 'Try a longer date range.'));
  else {
    let chart = null;
    if (name === 'revenue') {
      const max = Math.max(...r.rows.map(x => Math.max(x.invoiced || 0, x.collected || 0)), 1);
      chart = h('div', {class: 'mini-chart', role: 'img', 'aria-label': 'Invoiced and collected by month'}, ...r.rows.map(x => h('div', {class: 'mc-col', title: x.month + ': invoiced ' + fmt(x.invoiced, 'money') + ', collected ' + fmt(x.collected, 'money')},
        h('div', {class: 'mc-bars'}, (() => { const a = h('span', {class: 'mc-a'}); a.style.height = (x.invoiced / max * 100) + '%'; const b = h('span', {class: 'mc-b'}); b.style.height = (x.collected / max * 100) + '%'; return [a, b]; })()), h('small', {text: x.month.slice(2)}))),
        h('div', {class: 'mc-legend'}, h('span', {class: 'mc-a'}), h('span', {text: 'Invoiced'}), h('span', {class: 'mc-b'}), h('span', {text: 'Collected'})));
    }
    const thead = h('tr', null, ...r.columns.map(c => h('th', {class: c.type ? 'num' : '', text: c.label})));
    const tbody = h('tbody', null, ...r.rows.map(row => h('tr', null, ...r.columns.map(c => h('td', {class: (c.type ? 'num mono' : '') + (row[c.key] == null && c.type ? ' muted' : ''), text: fmt(row[c.key], c.type)})))));
    const foot = r.totals ? h('tfoot', null, h('tr', null, ...r.columns.map((c, i) => h('td', {class: c.type ? 'num mono' : '', text: i === 0 ? 'Total' : r.totals[c.key] != null ? fmt(r.totals[c.key], c.type) : ''})))) : null;
    if (chart) box.append(chart);
    box.append(h('div', {class: 'table-wrap'}, h('table', {class: 'report-table'}, h('thead', null, thead), tbody, foot)));
  }
  if (r.notes.length) box.append(h('div', {class: 'card-body report-notes'}, ...r.notes.map(n => h('p', {class: 'cell-sub', text: n}))));
  root.append(h('div', {class: 'reports-layout'}, nav, box));
};

/* ---------- Business: overview of how the business is doing ---------- */
PAGES.business = async root => {
  const [b, d, rv] = await Promise.all([api('business/insights?' + qs({tz: TZ})), api('insights/dashboard?' + qs({tz: TZ})), api('business/revenue?' + qs({tz: TZ})).catch(() => null)]);
  root.append(pageHead('Business', 'How the business is doing, in plain numbers.', h('a', {class: 'btn', href: '#/reports'}, icon('chart'), h('span', {text: 'All reports'}))));
  const k = (label, value, sub, href) => h('a', {class: 'card kpi small', href}, h('span', {text: label}), h('strong', {class: 'mono', text: value}), h('small', {text: sub}));
  const y = d.revenue.year;
  // Revenue: what clients were invoiced plus scrap metal and recycling sold (not billed to clients).
  if (rv) {
    const t = rv.yearToDate, m = rv.month, vs = rv.lastYearToDate.totalCents ? change(t.totalCents, rv.lastYearToDate.totalCents) : null;
    const share = t.totalCents ? Math.round(t.scrapCents / t.totalCents * 100) : 0;
    root.append(h('h2', {class: 'section-title', text: 'Revenue'}), h('div', {class: 'grid kpis metrics'},
      k('Total revenue ' + rv.year, short(t.totalCents), vs ? vs + ' vs same time last year' : 'Clients + scrap metal, year to date', '#/reports?r=revenue'),
      k('From clients', short(t.clientCents), 'Invoiced in ' + rv.year, '#/reports?r=revenue'),
      k('Scrap metal', short(t.scrapCents), t.scrapCents ? share + '% of revenue in ' + rv.year : 'Add it on a job: Scrap income', '#/reports?r=revenue'),
      k('This month', short(m.totalCents), short(m.clientCents) + ' clients · ' + short(m.scrapCents) + ' scrap', '#/reports?r=revenue')));
    if (rv.months.length) {
      const label = ym => new Date(ym + '-15T12:00:00').toLocaleDateString(undefined, {month: 'short'});
      const row = (a, c, sc, tot, strong) => h('tr', strong ? {class: 'total-row'} : null, h('td', {text: a}), h('td', {class: 'num', text: short(c)}), h('td', {class: 'num', text: short(sc)}), h('td', {class: 'num'}, h(strong ? 'strong' : 'span', {text: short(tot)})));
      const table = h('div', {class: 'table-wrap'}, h('table', null,
        h('thead', null, h('tr', null, h('th', {text: 'Month'}), h('th', {class: 'num', text: 'Clients'}), h('th', {class: 'num', text: 'Scrap'}), h('th', {class: 'num', text: 'Total'}))),
        h('tbody', null, ...rv.months.slice().reverse().map(x => row(label(x.month), x.clientCents, x.scrapCents, x.totalCents)), row('Total', t.clientCents, t.scrapCents, t.totalCents, true))));
      const c = card('Revenue by month, ' + rv.year, table, h('a', {class: 'btn sm', href: '#/reports?r=revenue', text: 'Report'}));
      c.style.marginTop = '18px'; root.append(c);
    }
    root.append(h('h2', {class: 'section-title', text: 'How you’re doing'}));
  }
  root.append(h('div', {class: 'grid kpis metrics'},
    k('Invoiced this year', short(y.cents), change(y.cents, y.prevCents) ? change(y.cents, y.prevCents) + ' vs last year' : 'Year to date', '#/reports?r=revenue'),
    k('Average job', d.averageJob == null ? '—' : short(d.averageJob), d.averageJob == null ? 'Needs 3+ invoices' : 'Last 90 days', '#/reports?r=clients'),
    k('Quote acceptance', d.acceptanceRate == null ? '—' : d.acceptanceRate + '%', d.acceptanceRate == null ? 'Needs 3+ decided quotes' : 'Last 90 days', '#/reports?r=quotes'),
    k('Lead conversion', d.leadConversion == null ? '—' : d.leadConversion + '%', d.leadConversion == null ? 'Needs 3+ requests' : 'Requests that got a quote', '#/reports?r=requests')));
  const grid = h('div', {class: 'insights'});
  for (const i of b.insights) grid.append(h('div', {class: 'card insight'}, h('div', {class: 'card-head'}, h('h3', {text: i.title}), h('a', {class: 'btn sm ghost', href: i.link, text: 'Report'})),
    h('div', {class: 'card-body'}, h('p', {class: 'headline', text: i.headline}),
      i.detail.length ? h('dl', {class: 'kv-compact'}, ...i.detail.flatMap(([a, v]) => [h('dt', {text: a}), h('dd', {text: v})])) : '')));
  grid.style.marginTop = '18px'; root.append(grid);
};
