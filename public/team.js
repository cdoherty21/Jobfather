// Team features: timesheets (clock in/out), job crew assignments, labor on jobs, and the crew (field) view.
// Loaded by app.js; uses the shared helpers on window.JF.
const {h, icon, api, toast, openDrawer, field, select, btn, card, props, two, pageHead, PAGES, go, route, fmtDate, money, emptyState, crumb, enc, qs, badge, act, jobWhen} = window.JF;
const me = () => window.JF.me();
export const level = u => !u ? 'office' : u.role === 'owner' ? 'owner' : u.access === 'crew' ? 'crew' : 'office';
const isManager = () => level(me()) !== 'crew';
const hrs = m => { const h_ = Math.floor(m / 60), mm = m % 60; return h_ ? h_ + 'h ' + String(mm).padStart(2, '0') + 'm' : mm + 'm'; };
const time = iso => new Date(iso).toLocaleTimeString(undefined, {hour: 'numeric', minute: '2-digit'});
const day = iso => new Date(iso).toLocaleDateString(undefined, {weekday: 'short', month: 'short', day: 'numeric'});
const pad = n => String(n).padStart(2, '0');
const localDate = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const localTime = d => pad(d.getHours()) + ':' + pad(d.getMinutes());
const toIso = (date, t) => { const d = new Date(date + 'T' + t); if (isNaN(d)) throw new Error('Enter a valid date and time'); return d.toISOString(); };
const weekStart = d => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
const mapsLink = a => 'https://www.google.com/maps/search/?api=1&query=' + enc(a);

// Jobs a person can clock into: crew → their assigned jobs; office → open jobs.
async function clockableJobs() {
  if (!isManager()) return (await api('crew/jobs')).filter(j => j.status !== 'completed');
  const [a, b] = await Promise.all([api('jobs?status=in_progress&limit=50'), api('jobs?status=scheduled&limit=100')]);
  return [...a, ...b];
}

/* ---------- Clock card ---------- */
const locate = () => window.JFMobile?.locate() ?? Promise.resolve(undefined);
export async function clockCard(onChange = () => route(), presetJob) {
  if ((window.JF.me()?.featuresOff || []).includes('timesheets')) return '';
  const s = await api('time/status');
  window.JFMobile?.setLocationOn(s.locationConsent);
  const body = h('div', {class: 'card-body clock'});
  const wrap = card('Time clock', body);
  if (s.open) {
    const since = h('strong', {class: 'mono clock-timer', text: hrs(s.open.minutes)});
    const tick = setInterval(() => { if (!document.body.contains(since)) return clearInterval(tick); since.textContent = hrs(Math.round((Date.now() - Date.parse(s.open.started_at)) / 60000)); }, 30000);
    body.append(h('div', {class: 'clock-state on'}, h('span', {class: 'dot b-green'}), h('div', null, h('div', null, h('span', {text: 'Clocked in since ' + time(s.open.started_at) + ' · '}), since), h('div', {class: 'cell-sub', text: s.open.job_title ? 'On: ' + s.open.job_title : 'General time (no job)'}))),
      h('div', {class: 'actions'}, btn('Clock out', () => clockOutDrawer(onChange), 'primary'), btn('Switch job', () => switchJob(onChange), '')));
  } else {
    const jobs = presetJob ? [presetJob] : await clockableJobs().catch(() => []);
    const sel = select(jobs.map(j => [j.id, j.title + (j.customer_name ? ' — ' + j.customer_name : '')]), presetJob?.id || null, 'General time (no job)');
    body.append(h('div', {class: 'clock-state'}, h('span', {class: 'dot b-gray'}), h('div', null, h('div', {text: 'Not clocked in'}), h('div', {class: 'cell-sub', text: 'Last 7 days: ' + hrs(s.last7dMinutes)}))),
      h('div', {class: 'clock-in-row'}, presetJob ? null : sel, btn('Clock in', () => act(async () => { await api('time/clock-in', 'POST', {jobId: sel.value || null, location: await locate()}); toast('Clocked in'); onChange(); }), 'primary', 'clock')));
  }
  return wrap;
}
function clockOutDrawer(onChange) {
  openDrawer('Clock out', body => {
    const note = h('textarea', {maxLength: 500, placeholder: 'Optional, e.g. “2 loads, 1 dump run”'});
    body.append(field('Note', note));
    return async () => { await api('time/clock-out', 'POST', {note: note.value.trim() || null, location: await locate()}); toast('Clocked out'); onChange(); };
  }, 'Clock out');
}
function switchJob(onChange) {
  openDrawer('Switch job', async body => {
    const jobs = await clockableJobs();
    const sel = select(jobs.map(j => [j.id, j.title + (j.customer_name ? ' — ' + j.customer_name : '')]), null, 'General time (no job)');
    body.append(h('p', {class: 'muted', text: 'Clocks you out of the current job and straight into the next one.'}), field('Next job', sel));
    return async () => { await api('time/clock-out', 'POST', {nextJobId: sel.value || null, location: await locate()}); toast('Switched'); onChange(); };
  }, 'Switch');
}

/* ---------- Timesheets page ---------- */
// Where someone clocked in/out (only recorded with their consent). Opens OpenStreetMap — free, no key.
const osm = (lat, lng) => 'https://www.openstreetmap.org/?mlat=' + lat + '&mlon=' + lng + '#map=17/' + lat + '/' + lng;
function placeLinks(e) {
  const parts = [[e.start_lat, e.start_lng, 'In'], [e.end_lat, e.end_lng, 'Out']].filter(([lat]) => lat != null);
  return parts.length ? h('div', {class: 'cell-sub'}, ...parts.map(([lat, lng, l], i) => h('span', null, i ? ' · ' : '📍 ', h('a', {href: osm(lat, lng), target: '_blank', rel: 'noopener', text: 'Clock ' + l.toLowerCase() + ' location'})))) : null;
}
PAGES.time = async (root, id, params) => {
  const manager = isManager(), owner = me()?.role === 'owner';
  const start = params.get('week') ? new Date(params.get('week') + 'T00:00') : weekStart(new Date());
  const end = new Date(start); end.setDate(end.getDate() + 7);
  const who = manager ? params.get('user') || '' : '';
  const link = (d, u = who) => '#/time?' + qs({week: localDate(d), user: u});
  const [entries, members] = await Promise.all([api('time/entries?' + qs({from: start.toISOString(), to: end.toISOString(), user_id: who})), manager ? api('team/members') : []]);
  const prev = new Date(start); prev.setDate(prev.getDate() - 7);
  const next = new Date(start); next.setDate(next.getDate() + 7);
  const pending = entries.filter(e => !e.approved_at && !e.running);
  const actions = [btn('Add time', () => entryForm(null, members), '', 'plus')];
  if (manager && pending.length) actions.push(btn('Approve ' + pending.length, () => act(async () => { const r = await api('time/approve', 'POST', {ids: pending.map(e => e.id)}); toast(r.approved + ' approved'); route(); }), '', 'check'));
  if (manager) actions.push(h('a', {class: 'btn', href: '/api/time/export?' + qs({from: start.toISOString(), to: end.toISOString(), user_id: who, tz: Intl.DateTimeFormat().resolvedOptions().timeZone}), download: ''}, h('span', {text: 'Export CSV'})));
  root.append(pageHead(manager ? 'Timesheets' : 'My timesheet', manager ? 'Hours worked by the team, by job. Approve them before payroll.' : 'Your hours. Clock in when you start and out when you finish.', ...actions));
  root.append(await clockCard());
  const last = new Date(end); last.setDate(last.getDate() - 1);
  const bar = h('div', {class: 'toolbar week-bar'}, h('a', {class: 'btn sm', href: link(prev), 'aria-label': 'Previous week'}, icon('left')),
    h('strong', {text: start.toLocaleDateString(undefined, {month: 'short', day: 'numeric'}) + ' – ' + last.toLocaleDateString(undefined, {month: 'short', day: 'numeric', year: 'numeric'})}),
    h('a', {class: 'btn sm', href: link(next), 'aria-label': 'Next week'}, icon('right')), h('a', {class: 'btn sm ghost', href: link(weekStart(new Date())), text: 'This week'}));
  if (manager) { const s = select(members.map(m => [m.id, m.name]), who, 'Everyone'); s.onchange = () => { location.hash = link(start, s.value); }; bar.append(s); }
  const box = h('div', {class: 'card'}, bar);
  if (!entries.length) box.append(emptyState('No time this week', manager ? 'Entries appear here when the team clocks in, or add time by hand.' : 'Clock in above when you start work.'));
  else {
    const people = {};
    for (const e of entries) (people[e.user_id] ??= {name: e.user_name, rows: []}).rows.push(e);
    const tbody = h('tbody');
    for (const p of Object.values(people)) {
      const total = p.rows.reduce((n, e) => n + e.minutes, 0), cost = p.rows.reduce((n, e) => n + (e.costCents || 0), 0);
      if (manager) tbody.append(h('tr', {class: 'group-row'}, h('td', {colspan: 4}, h('strong', {text: p.name})), h('td', {class: 'num'}, h('strong', {class: 'mono', text: hrs(total)})), h('td', {class: 'num hide-sm', text: owner ? money(cost) : ''}), h('td')));
      for (const e of p.rows) tbody.append(h('tr', null,
        h('td', {text: day(e.started_at)}),
        h('td', null, e.job_id ? h('a', {href: '#/jobs/' + enc(e.job_id), text: e.job_title}) : h('span', {class: 'cell-sub', text: 'General'}), e.note ? h('div', {class: 'cell-sub', text: e.note}) : null, placeLinks(e)),
        h('td', {class: 'mono', text: time(e.started_at)}), h('td', {class: 'mono', text: e.running ? 'now' : time(e.ended_at)}),
        h('td', {class: 'num mono', text: hrs(e.minutes)}),
        h('td', {class: 'num hide-sm'}, e.running ? h('span', {class: 'badge b-blue', text: 'Clocked in'}) : e.approved_at ? h('span', {class: 'badge b-green', text: 'Approved'}) : h('span', {class: 'badge b-amber', text: e.source === 'manual' ? 'Added by hand' : 'Pending'})),
        h('td', {class: 'num'}, !e.running && (manager || !e.approved_at) ? btn('Edit', () => entryForm(e, members), 'sm ghost') : null)));
    }
    box.append(h('div', {class: 'table-wrap'}, h('table', null, h('thead', null, h('tr', null, h('th', {text: 'Day'}), h('th', {text: 'Job'}), h('th', {text: 'In'}), h('th', {text: 'Out'}), h('th', {class: 'num', text: 'Hours'}), h('th', {class: 'num hide-sm', text: owner ? 'Status / cost' : 'Status'}), h('th'))), tbody)));
    const total = entries.reduce((n, e) => n + e.minutes, 0);
    box.append(h('div', {class: 'totals'}, h('div', {class: 'grand'}, h('span', {text: 'Week total'}), h('span', {class: 'mono', text: hrs(total) + (owner ? ' · ' + money(entries.reduce((n, e) => n + (e.costCents || 0), 0)) : '')}))));
  }
  root.append(box);
  if (owner && members.length) root.append(h('div', {class: 'note', text: 'Labor cost uses each person’s hourly rate (Settings → Team → Edit). Only owners see rates and costs.'}));
};

function entryForm(e, members) {
  openDrawer(e ? 'Edit time' : 'Add time', async body => {
    const now = new Date(), s = e ? new Date(e.started_at) : new Date(now.getTime() - 3600000), en = e?.ended_at ? new Date(e.ended_at) : now;
    const date = h('input', {type: 'date', required: true, value: localDate(s), max: localDate(now)});
    const t1 = h('input', {type: 'time', required: true, value: localTime(s)}), t2 = h('input', {type: 'time', required: true, value: localTime(en)});
    const jobs = await clockableJobs().catch(() => []);
    if (e?.job_id && !jobs.some(j => j.id === e.job_id)) jobs.unshift({id: e.job_id, title: e.job_title});
    const job = select(jobs.map(j => [j.id, j.title + (j.customer_name ? ' — ' + j.customer_name : '')]), e?.job_id || null, 'General time (no job)');
    const note = h('textarea', {maxLength: 500, value: e?.note || ''});
    const person = isManager() && !e ? select(members.map(m => [m.id, m.name]), me().id, 'Who') : null;
    if (person) body.append(field('Person', person));
    body.append(field('Date', date), h('div', {class: 'row2'}, field('Start', t1), field('End', t2, 'If it ends after midnight, it counts into the next day.')), field('Job', job), field('Note', note));
    if (e?.approved_at) body.append(h('div', {class: 'note warn', text: 'This entry is approved. Saving a change will need approval again.'}));
    if (e) body.append(h('div', null, btn('Delete entry', () => act(async () => { if (!confirm('Delete this time entry?')) return; await api('time/entries/' + e.id + '/delete', 'POST', {}); toast('Deleted'); window.JF.closeDrawer(); route(); }), 'sm danger')));
    return async () => {
      const startedAt = toIso(date.value, t1.value); let endedAt = toIso(date.value, t2.value);
      if (endedAt <= startedAt) { const d = new Date(endedAt); d.setDate(d.getDate() + 1); endedAt = d.toISOString(); }
      const data = {startedAt, endedAt, jobId: job.value || null, note: note.value.trim() || null};
      if (e) await api('time/entries/' + e.id, 'PATCH', data); else await api('time/entries', 'POST', {...data, ...(person ? {userId: person.value} : {})});
      toast(e ? 'Time updated' : 'Time added'); route();
    };
  }, e ? 'Save' : 'Add time');
}

/* ---------- Office job page: crew + labor ---------- */
export async function jobCards(j, main, side) {
  const [crew, labor] = await Promise.all([api('jobs/' + enc(j.id) + '/crew'), api('jobs/' + enc(j.id) + '/labor')]);
  side.prepend(card('Crew', h('div', {class: 'card-body'},
    crew.length ? h('ul', {class: 'list-plain compact'}, ...crew.map(c => h('li', null, h('span', {class: 'person'}, window.JF.initials(c.name), h('span', {text: c.name}))))) : h('p', {class: 'cell-sub', text: 'Nobody assigned yet. Assigned crew see this job in their app and get a notification.'})),
    btn(crew.length ? 'Change' : 'Assign crew', () => assignCrew(j, crew), 'sm', 'users')));
  const rows = [['Hours logged', hrs(labor.minutes)], ...labor.people.map(p => [p.name, hrs(p.minutes)])];
  if (labor.costCents != null) rows.push(['Labor cost', h('strong', {class: 'mono', text: money(labor.costCents)})]);
  main.append(card('Time on this job', h('div', {class: 'card-body'}, props(rows)), h('a', {class: 'btn sm', href: '#/time', text: 'Timesheets'})));
}
function assignCrew(j, current) {
  openDrawer('Crew for ' + j.title, async body => {
    const members = await api('team/members');
    const on = new Set(current.map(c => c.id));
    const boxes = members.map(m => { const i = h('input', {type: 'checkbox', value: m.id, checked: on.has(m.id)}); return [i, h('label', {class: 'field check'}, i, h('span', {text: m.name + (m.level === 'crew' ? '' : m.level === 'owner' ? ' (owner)' : ' (office)')}))]; });
    body.append(h('p', {class: 'muted', text: 'People you add see this job in their app (address, client phone, work to do — no prices) and get a notification.'}), ...boxes.map(b => b[1]));
    return async () => { await api('jobs/' + enc(j.id) + '/crew', 'POST', {userIds: boxes.filter(b => b[0].checked).map(b => b[0].value)}); toast('Crew updated'); route(); };
  }, 'Save crew');
}

/* ---------- Crew (field) view ---------- */
const CREW_EXPENSES = ['Dump / disposal fees', 'Fuel & mileage', 'Equipment rental', 'Supplies', 'Other'];
function crewJobCard(j) {
  return h('a', {class: 'card crew-job', href: '#/jobs/' + enc(j.id)},
    h('div', {class: 'crew-job-top'}, h('strong', {text: j.title}), badge('jobs', j.status)),
    h('div', {class: 'cell-sub', text: jobWhen(j)}),
    j.property_address ? h('div', {class: 'person'}, icon('pin'), h('span', {text: j.property_address})) : null,
    h('div', {class: 'cell-sub', text: j.customer_name + (j.crew_names ? ' · Crew: ' + j.crew_names : '')}));
}
async function crewHome(root) {
  const jobs = await api('crew/jobs');
  const name = (me().name || me().username).split(' ')[0];
  root.append(pageHead('Hi ' + name, 'Your jobs and time clock.'));
  root.append(await clockCard());
  const todayKey = localDate(new Date());
  const today = jobs.filter(j => j.scheduled_start && localDate(new Date(j.scheduled_start)) <= todayKey && localDate(new Date(j.scheduled_end || j.scheduled_start)) >= todayKey);
  const later = jobs.filter(j => !today.includes(j));
  root.append(h('h2', {class: 'section-title', text: 'Today'}), today.length ? h('div', {class: 'stack'}, ...today.map(crewJobCard)) : h('div', {class: 'card'}, emptyState('Nothing scheduled today', 'Jobs you’re assigned to show up here.')));
  if (later.length) root.append(h('h2', {class: 'section-title', text: 'Coming up'}), h('div', {class: 'stack'}, ...later.map(crewJobCard)));
}
async function crewJobPage(root, id) {
  const j = await api('crew/jobs/' + enc(id));
  const actions = [];
  if (['scheduled', 'unscheduled'].includes(j.status)) actions.push(btn('Start job', () => act(async () => { await api('crew/jobs/' + enc(j.id) + '/status', 'POST', {status: 'in_progress'}); toast('Job started'); route(); }), 'primary'));
  if (j.status === 'in_progress') actions.push(btn('Mark complete', () => act(async () => { if (!confirm('Mark this job complete?')) return; await api('crew/jobs/' + enc(j.id) + '/status', 'POST', {status: 'completed'}); toast('Job completed — nice work'); route(); }), 'primary', 'check'));
  root.append(crumb('#/', 'My jobs'), h('div', {class: 'detail-head'}, h('div', null, h('h1', {text: j.title}), h('div', {class: 'meta'}, badge('jobs', j.status), h('span', {text: jobWhen(j)}))), h('div', {class: 'actions'}, ...actions)));
  const tel = j.customer_phone ? h('a', {class: 'btn', href: 'tel:' + j.customer_phone.replace(/[^+0-9]/g, '')}, icon('phone'), h('span', {text: 'Call ' + j.customer_name.split(' ')[0]})) : null;
  const where = j.property_address ? h('a', {class: 'btn', href: mapsLink(j.property_address), target: '_blank', rel: 'noopener'}, icon('pin'), h('span', {text: 'Directions'})) : null;
  const main = h('div', {class: 'stack'},
    j.instructions ? card('Instructions', h('div', {class: 'card-body'}, h('p', {class: 'request-text', text: j.instructions}))) : '',
    card('Where & who', h('div', {class: 'card-body'}, props([['Address', j.property_address || '—'], ['Client', j.customer_name], ['Phone', j.customer_phone || '—'], ['Crew', j.crew_names || '—']]), h('div', {class: 'actions', style: 'margin-top:12px'}, where, tel))),
    card('Work to do', h('div', {class: 'card-body'}, j.workItems.length ? h('ul', {class: 'list-plain compact'}, ...j.workItems.map(i => h('li', {text: (i.quantity !== 1 ? i.quantity + ' × ' : '') + i.description}))) : h('p', {class: 'cell-sub', text: 'No item list on this job.'}), j.clientNotes ? h('p', {class: 'request-text', text: 'Client said: ' + j.clientNotes}) : null)));
  const side = h('div', {class: 'stack'}, await clockCard(() => route(), j.status !== 'completed' ? j : null),
    card('Dump tickets & costs', h('div', {class: 'card-body'}, h('p', {class: 'cell-sub', text: 'Log dump fees (with weight), fuel or supplies for this job.'})), btn('Add cost', () => crewExpense(j), 'sm', 'plus')));
  root.append(h('div', {class: 'grid detail'}, main, side));
  if (window.JFForms) await window.JFForms.jobCards(j, main, side).catch(e => console.error(e));
  if (window.JFCatalog) await window.JFCatalog.fieldsCard('job', j.id, main, {readOnly: true}).catch(() => {});
  if (window.JFJunk) await window.JFJunk.crewCards(j, main, side).catch(e => console.error(e));
  const cp = await api('jobs/' + enc(j.id) + '/request-photos').catch(() => null);
  if (cp?.photos?.length) main.append(card('Photos from the customer', h('div', {class: 'card-body'}, window.JF.photoGrid(cp.photos, 'sent with their request'))));
}
function crewExpense(j) {
  openDrawer('Add cost', body => {
    const cat = select(CREW_EXPENSES.map(c => [c, c]), CREW_EXPENSES[0], 'Category');
    const amt = h('input', {type: 'number', min: '0', step: '0.01', required: true, inputmode: 'decimal'}), wt = h('input', {type: 'number', min: '0', step: '1', inputmode: 'numeric'});
    body.append(field('Category', cat), h('div', {class: 'row2'}, field('Amount ($)', amt), field('Weight (lb)', wt, 'From the dump ticket')));
    return async () => { await api('crew/jobs/' + enc(j.id) + '/expenses', 'POST', {category: cat.value, amount_cents: Math.round(Number(amt.value) * 100), weight_lb: wt.value === '' ? null : Number(wt.value)}); toast('Cost added'); };
  }, 'Add');
}

// Called by app.js once the signed-in user is known.
export function setupCrew(NAV) {
  NAV.splice(0, NAV.length, ['', 'home', 'My jobs'], ['tasks', 'check', 'My tasks'], ['time', 'clock', 'My timesheet'], ['settings', 'users', 'My account']);
  PAGES[''] = crewHome;
  PAGES.jobs = (root, id) => id ? crewJobPage(root, id) : (go(''), crewHome(root));
  for (const k of ['clients', 'requests', 'quotes', 'invoices', 'payments', 'expenses', 'estimator', 'schedule']) PAGES[k] = async root => { root.append(h('div', {class: 'card'}, emptyState('Not available', 'Your account shows your assigned jobs and your time. Ask an owner if you need more access.'))); };
  document.body.classList.add('crew-mode');
}
window.JFTeam = {level, setupCrew, jobCards, clockCard};
