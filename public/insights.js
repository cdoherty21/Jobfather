// Home dashboard (command center + daily briefing) and the Reports & insights page. Uses window.JF helpers.
const {h, icon, api, toast, openDrawer, field, btn, card, pageHead, PAGES, go, route, emptyState, enc, qs, act, money, badge, recordForm} = window.JF;
const me = () => window.JF.me();
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
const short = c => c == null ? '—' : new Intl.NumberFormat('en-US', {style: 'currency', currency: 'USD', maximumFractionDigits: 0}).format(c / 100);
const change = (a, b) => { if (!b) return a ? 'new' : null; const p = Math.round((a - b) / b * 100); return (p >= 0 ? '▲ ' : '▼ ') + Math.abs(p) + '%'; };
const HIDE_KEY = 'jf-home-hidden';
const hidden = () => { try { return new Set(JSON.parse(localStorage.getItem(HIDE_KEY) || '[]')); } catch { return new Set(); } };
const SECTIONS = [['briefing', 'Daily briefing'], ['actions', 'Action required'], ['revenue', 'Revenue'], ['goal', 'Monthly goal'], ['metrics', 'Key numbers'], ['today', 'Today’s visits & team'], ['activity', 'Recent activity']];

/* ---------- Home ---------- */
const legacyHome = PAGES[''];
PAGES[''] = async root => {
  const u = me();
  if (u && u.role !== 'owner' && u.access === 'crew') return legacyHome(root);
  const now = new Date(), startDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const [d, b, around] = await Promise.all([api('insights/dashboard?' + qs({tz: TZ})), api('insights/briefing?' + qs({tz: TZ})), api('jobs?' + qs({scheduled_start_from: new Date(startDay - 7 * 86400000).toISOString(), scheduled_start_to: new Date(startDay.getTime() + 2 * 86400000).toISOString(), limit: 100}))]);
  const hide = hidden(), show = k => !hide.has(k);
  const hr = now.getHours();
  root.append(pageHead(hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening', now.toLocaleDateString(undefined, {weekday: 'long', month: 'long', day: 'numeric'}),
    btn('Customize', customize, 'ghost'), h('a', {class: 'btn', href: '#/reports'}, icon('calc'), h('span', {text: 'Reports'})), h('a', {class: 'btn', href: '#/schedule'}, icon('calendar'), h('span', {text: 'Schedule'}))));
  const top = h('div', {class: 'grid two home-top'});
  if (show('briefing')) top.append(card('Daily briefing', h('ul', {class: 'briefing'}, ...b.lines.map(l => h('li', {text: l})))));
  if (show('actions')) top.append(card('Action required', d.actions.length ? h('ul', {class: 'list-plain actions-list'}, ...d.actions.map(a => h('li', {class: a.urgent ? 'urgent' : ''}, h('a', {href: a.link}, h('span', {class: 'count-pill', text: String(a.count)}), h('span', {text: a.label}), icon('right')))))
    : emptyState('All clear', 'Nothing needs your attention right now.')));
  if (top.children.length) root.append(top);
  if (show('revenue')) {
    const box = h('div', {class: 'grid kpis'});
    for (const [k, label, prev] of [['today', 'Today', 'yesterday'], ['week', 'This week', 'last week'], ['month', 'This month', 'last month'], ['year', 'This year', 'last year']]) {
      const r = d.revenue[k], c = d.cash[k], ch = change(r.cents, r.prevCents);
      box.append(h('a', {class: 'card kpi', href: '#/reports?r=revenue'}, h('span', {text: label + ' · invoiced'}), h('strong', {class: 'mono', text: short(r.cents)}),
        h('small', null, h('span', {text: 'Collected ' + short(c.cents)}), ch ? h('span', {class: 'delta ' + (ch.startsWith('▼') ? 'down' : 'up'), text: ' · ' + ch + ' vs ' + prev}) : null)));
    }
    root.append(box);
  }
  if (show('goal')) {
    const g = d.goal, m = d.revenue.month.cents, pct = g ? Math.min(100, Math.round(m / g * 100)) : 0;
    const bar = h('div', {class: 'progress'}, h('span')); bar.firstChild.style.width = pct + '%';
    const body = g ? h('div', {class: 'card-body'}, h('div', {class: 'goal-row'}, h('strong', {class: 'mono', text: short(m) + ' of ' + short(g)}), h('span', {class: 'cell-sub', text: pct + '%'})), bar,
      h('p', {class: 'cell-sub', text: d.projection != null ? 'On pace for about ' + short(d.projection) + ' this month (projection from your month-to-date pace).' : 'A projection appears after the first few days of the month.'}))
      : h('div', {class: 'card-body'}, h('p', {class: 'cell-sub', text: 'Set a monthly revenue goal to track progress and your projected month.'}));
    root.append(card('Monthly goal', body, me()?.role === 'owner' ? btn(g ? 'Change' : 'Set goal', () => goalForm(g), 'sm') : null));
  }
  if (show('metrics')) {
    const k = (label, value, sub, href) => h('a', {class: 'card kpi small', href}, h('span', {text: label}), h('strong', {class: 'mono', text: value}), h('small', {text: sub}));
    const gp = d.grossProfit;
    root.append(h('div', {class: 'grid kpis metrics'},
      k('Outstanding', short(d.outstanding.cents), d.outstanding.count + ' unpaid invoice' + (d.outstanding.count === 1 ? '' : 's'), '#/invoices?status=sent'),
      k('Overdue', short(d.overdue.cents), d.overdue.count ? d.overdue.count + ' past due' : 'Nothing overdue', '#/reports?r=aging'),
      k('Quotes waiting', String(d.pendingQuotes.count), short(d.pendingQuotes.cents) + ' in value', '#/quotes?status=sent'),
      k('Quote acceptance', d.acceptanceRate == null ? '—' : d.acceptanceRate + '%', d.acceptanceRate == null ? 'Not enough decided quotes yet' : 'Last 90 days · ' + d.acceptanceSample + ' decided', '#/reports?r=quotes'),
      k('Average job', d.averageJob == null ? '—' : short(d.averageJob), d.averageJob == null ? 'Needs 3+ invoices' : 'Last 90 days', '#/reports?r=clients'),
      k('Lead conversion', d.leadConversion == null ? '—' : d.leadConversion + '%', d.leadConversion == null ? 'Needs 3+ requests' : 'Requests quoted · 90 days', '#/reports?r=requests'),
      k('Job completion', d.completionRate == null ? '—' : d.completionRate + '%', d.completionRate == null ? 'Needs 3+ jobs' : 'Scheduled jobs done · 30 days', '#/jobs?status=completed'),
      k('Gross profit · month', gp.profitCents == null ? '—' : short(gp.profitCents) + (gp.marginPct != null ? ' · ' + gp.marginPct + '%' : ''), gp.jobs ? gp.jobsWithCosts + ' of ' + gp.jobs + ' jobs have costs' + (gp.jobsWithCosts < gp.jobs ? ' (incomplete)' : '') : 'No completed jobs yet', '#/reports?r=profit')));
  }
  if (show('today')) {
    const key = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toDateString();
    const today = around.filter(j => j.status !== 'cancelled' && j.scheduled_start && new Date(j.scheduled_start).toDateString() === key).sort((a, b) => a.scheduled_start.localeCompare(b.scheduled_start));
    const visits = today.length ? h('ul', {class: 'list-plain'}, ...today.map(j => h('li', null, h('a', {href: '#/jobs/' + enc(j.id)}, h('div', null, h('div', {class: 'cell-main', text: (j.all_day ? 'All day' : new Date(j.scheduled_start).toLocaleTimeString(undefined, {hour: 'numeric', minute: '2-digit'})) + ' · ' + j.title}), h('div', {class: 'cell-sub', text: [j.customer_name, j.crew_names ? 'Crew: ' + j.crew_names : 'No crew'].join(' · ')}))), badge('jobs', j.status))))
      : emptyState('No visits today', 'Jobs scheduled for today show here.', btn('Schedule a job', () => recordForm('jobs', null, {}, id => go('jobs/' + enc(id))), 'sm', 'plus'));
    const team = d.team.length ? h('ul', {class: 'list-plain'}, ...d.team.map(t => h('li', null, h('span', {class: 'person'}, window.JF.initials(t.name), h('span', {text: t.name})), h('span', {class: 'badge ' + (t.clocked ? 'b-green' : t.jobs ? 'b-blue' : 'b-gray'), text: t.clocked ? 'Clocked in' : t.jobs ? t.jobs + ' job' + (t.jobs === 1 ? '' : 's') + ' today' : 'Available'}))))
      : h('div', {class: 'card-body'}, h('p', {class: 'cell-sub', text: 'Add crew under Settings → Team to see who’s working today.'}));
    const g = h('div', {class: 'grid two'}, card('Today’s visits', visits), card('Team today', team)); g.style.marginTop = '18px'; root.append(g);
  }
  if (show('activity')) {
    const c = card('Recent activity', d.activity.length ? h('ul', {class: 'list-plain'}, ...d.activity.map(a => h('li', null, h('a', {href: a.link, text: a.label}), h('span', {class: 'cell-sub', text: new Date(/Z$/.test(a.at) ? a.at : a.at.replace(' ', 'T') + 'Z').toLocaleString(undefined, {month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'})}))))
      : emptyState('Nothing yet', 'Payments, requests and quote responses show up here.'));
    c.style.marginTop = '18px'; root.append(c);
  }
};
function customize() {
  openDrawer('Customize home', body => {
    const hide = hidden(), boxes = SECTIONS.map(([k, l]) => { const i = h('input', {type: 'checkbox', checked: !hide.has(k)}); return [k, i, h('label', {class: 'field check'}, i, h('span', {text: l}))]; });
    body.append(h('p', {class: 'muted', text: 'Choose what shows on your home page (saved on this device).'}), ...boxes.map(b => b[2]));
    return async () => { localStorage.setItem(HIDE_KEY, JSON.stringify(boxes.filter(b => !b[1].checked).map(b => b[0]))); route(); };
  }, 'Save');
}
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
