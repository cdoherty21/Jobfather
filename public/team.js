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
    const sel = select(jobs.map(j => [j.id, window.JF.jobLabel(j)]), presetJob?.id || null, 'General time (no job)');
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
    const sel = select(jobs.map(j => [j.id, window.JF.jobLabel(j)]), null, 'General time (no job)');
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

function entryForm(e, members, jobId = null) {
  openDrawer(e ? 'Edit time' : jobId && !isManager() ? 'Log my hours' : 'Add time', async body => {
    const now = new Date(), s = e ? new Date(e.started_at) : new Date(now.getTime() - 3600000), en = e?.ended_at ? new Date(e.ended_at) : now;
    const date = h('input', {type: 'date', required: true, value: localDate(s), max: localDate(now)});
    const t1 = h('input', {type: 'time', value: localTime(s)}), t2 = h('input', {type: 'time', value: localTime(en)});
    const hh = h('input', {type: 'number', min: '0', max: '24', step: '1', inputMode: 'numeric', placeholder: '0'}), mm = h('input', {type: 'number', min: '0', max: '59', step: '1', inputMode: 'numeric', placeholder: '0'});
    const jobs = await api('time/jobs').catch(() => []);
    if (e?.job_id && !jobs.some(j => j.id === e.job_id)) jobs.unshift({id: e.job_id, title: e.job_title});
    const label = j => window.JF.jobLabel(j) + (j.scheduled_start ? ' · ' + new Date(j.scheduled_start).toLocaleDateString(undefined, {month: 'short', day: 'numeric'}) : '');
    const job = select(jobs.map(j => [j.id, label(j)]), e?.job_id || jobId || null, 'General time (no job)');
    if (jobId && !isManager()) job.required = true;
    const note = h('textarea', {maxLength: 500, value: e?.note || ''});
    const person = isManager() && !e ? select(members.map(m => [m.id, m.name]), me().id, 'Who') : null;
    // Two ways to enter time (new entries): start & end, or hours & minutes.
    const modeSE = h('input', {type: 'radio', name: 'emode', checked: true}), modeHM = h('input', {type: 'radio', name: 'emode'});
    const se = h('div', {class: 'row2'}, field('Start', t1), field('End', t2, 'If it ends after midnight, it counts into the next day.'));
    const hm = h('div', {class: 'row2', hidden: true}, field('Hours', hh), field('Minutes', mm));
    modeSE.onchange = modeHM.onchange = () => { se.hidden = !modeSE.checked; hm.hidden = !modeHM.checked; };
    if (person) body.append(field('Person', person));
    body.append(field('Job', job));
    if (!e) body.append(h('div', {class: 'field'}, h('label', {text: 'How do you want to enter it?'}), h('div', {class: 'mode-pick'}, h('label', {class: 'check-inline'}, modeSE, h('span', {text: 'Start & end time'})), h('label', {class: 'check-inline'}, modeHM, h('span', {text: 'Hours & minutes'})))));
    body.append(field('Date', date), se, hm, field('Note', note));
    if (e?.approved_at) body.append(h('div', {class: 'note warn', text: 'This entry is approved. Saving a change will need approval again.'}));
    if (e) body.append(h('div', null, btn('Delete entry', () => act(async () => { if (!confirm('Delete this time entry?')) return; await api('time/entries/' + e.id + '/delete', 'POST', {}); toast('Deleted'); window.JF.closeDrawer(); route(); }), 'sm danger')));
    return async () => {
      if (job.required && !job.value) throw new Error('Choose the job');
      let data;
      if (!e && modeHM.checked) {
        const total = (Number(hh.value) || 0) * 60 + (Number(mm.value) || 0);
        if (total < 1) throw new Error('Enter the hours and minutes');
        const j = jobs.find(x => x.id === job.value), at = j?.scheduled_start && localDate(new Date(j.scheduled_start)) === date.value ? localTime(new Date(j.scheduled_start)) : '08:00';
        data = {startedAt: toIso(date.value, at), minutes: total};
      } else {
        if (!t1.value || !t2.value) throw new Error('Enter the start and end time');
        const startedAt = toIso(date.value, t1.value); let endedAt = toIso(date.value, t2.value);
        if (endedAt <= startedAt) { const d = new Date(endedAt); d.setDate(d.getDate() + 1); endedAt = d.toISOString(); }
        data = {startedAt, endedAt};
      }
      Object.assign(data, {jobId: job.value || null, note: note.value.trim() || null});
      if (e) await api('time/entries/' + e.id, 'PATCH', data); else await api('time/entries', 'POST', {...data, ...(person ? {userId: person.value} : {})});
      toast(e ? 'Time updated' : 'Time added'); route();
    };
  }, e ? 'Save' : 'Add time');
}

/* ---------- Office job page: crew + labor ---------- */
export async function jobCards(j, main, side) {
  const crew = await api('jobs/' + enc(j.id) + '/crew');
  side.prepend(card('Crew', h('div', {class: 'card-body'},
    crew.length ? h('ul', {class: 'list-plain compact'}, ...crew.map(c => h('li', null, h('span', {class: 'person'}, window.JF.initials(c.name), h('span', {text: c.name}))))) : h('p', {class: 'cell-sub', text: 'Nobody assigned yet. Assigned crew see this job in their app and get a notification.'})),
    btn(crew.length ? 'Change' : 'Assign crew', () => assignCrew(j, crew), 'sm', 'users')));
  main.append(await jobTimeCard(j));
}

// Time on this job, entered job by job: pick workers, then a start and end time or hours and minutes. The job's
// Labor cost (in Job costs) follows these entries automatically. Entries also appear in Timesheets.
async function jobTimeCard(j) {
  const t = await api('jobs/' + enc(j.id) + '/time');
  const owner = me()?.role === 'owner';
  const span = e => e.running ? 'Started ' + time(e.startedAt) + ' · still clocked in' : time(e.startedAt) + ' – ' + time(e.endedAt);
  const list = t.entries.length ? h('ul', {class: 'list-plain time-list'}, ...t.entries.map(e => h('li', null,
    h('div', {class: 'grow'}, h('div', {class: 'cell-main', text: e.name + ' · ' + hrs(e.minutes)}), h('div', {class: 'cell-sub', text: day(e.startedAt) + ' · ' + span(e) + (e.note ? ' · ' + e.note : '')})),
    owner && e.costCents != null ? h('span', {class: 'mono', text: money(e.costCents)}) : '',
    e.running ? '' : btn('Edit', () => editJobTime(j, e), 'sm ghost'),
    btn('Remove', () => { if (!confirm('Remove ' + e.name + '’s ' + hrs(e.minutes) + ' on this job?')) return; act(async () => { await api('time/entries/' + e.id + '/delete', 'POST', {}); toast('Time removed'); route(); }); }, 'sm ghost danger'))))
    : h('p', {class: 'cell-sub', text: 'No time on this job yet. Add workers’ time and the labor cost goes into Job costs.'});
  const totals = t.entries.length ? h('div', {class: 'route-total'}, h('span', {text: 'Total: '}), h('strong', {class: 'mono', text: hrs(t.minutes) + (owner && t.costCents != null ? ' · ' + money(t.costCents) + ' labor (in Job costs)' : '')})) : '';
  const noRate = owner ? [...new Set(t.entries.filter(e => !t.members.find(m => m.id === e.userId)?.hasRate).map(e => e.name))] : [];
  const c = card('Time on this job', h('div', {class: 'card-body stack'}, list, totals,
    noRate.length ? h('div', {class: 'note warn', text: 'No hourly rate set for ' + noRate.join(', ') + ', so their time adds $0 labor. Set rates in Settings → Team.'}) : ''),
    btn('Add time', () => addJobTime(j, t.members), 'sm', 'plus'));
  c.id = 'time-card'; return c;
}
function jobDay(j) { return j.scheduled_start ? localDate(new Date(j.scheduled_start)) : localDate(new Date()); }
function addJobTime(j, members) {
  openDrawer('Add time on this job', body => {
    const picks = members.map(m => ({m, box: h('input', {type: 'checkbox'})}));
    const who = h('div', {class: 'check-list'}, ...picks.map(({m, box}) => h('label', {class: 'field check'}, box, h('span', {text: m.name + (m.hasRate ? '' : ' (no hourly rate)')}))));
    const modeSE = h('input', {type: 'radio', name: 'tmode', checked: true}), modeHM = h('input', {type: 'radio', name: 'tmode'});
    const date = h('input', {type: 'date', value: jobDay(j), required: true});
    const st = j.scheduled_start ? new Date(j.scheduled_start) : null, en = j.scheduled_end ? new Date(j.scheduled_end) : null;
    const start = h('input', {type: 'time', value: st && !j.all_day ? localTime(st) : '08:00'}), end = h('input', {type: 'time', value: en && !j.all_day ? localTime(en) : '12:00'});
    const hh = h('input', {type: 'number', min: '0', max: '24', step: '1', inputMode: 'numeric', placeholder: '0'}), mm = h('input', {type: 'number', min: '0', max: '59', step: '1', inputMode: 'numeric', placeholder: '0'});
    const note = h('input', {type: 'text', maxLength: 200, placeholder: 'Optional'});
    const se = h('div', {class: 'row2'}, field('Start time', start), field('End time', end));
    const hm = h('div', {class: 'row2', hidden: true}, field('Hours', hh), field('Minutes', mm));
    const sync = () => { se.hidden = !modeSE.checked; hm.hidden = !modeHM.checked; };
    modeSE.onchange = modeHM.onchange = sync;
    body.append(field('Workers', who, 'Pick everyone who worked; each gets the same time.'),
      h('div', {class: 'field'}, h('label', {text: 'How do you want to enter it?'}), h('div', {class: 'mode-pick'}, h('label', {class: 'check-inline'}, modeSE, h('span', {text: 'Start & end time'})), h('label', {class: 'check-inline'}, modeHM, h('span', {text: 'Hours & minutes'})))),
      field('Date', date), se, hm, field('Note', note));
    return async () => {
      const userIds = picks.filter(p => p.box.checked).map(p => p.m.id);
      if (!userIds.length) throw new Error('Pick at least one worker');
      let payload;
      if (modeSE.checked) {
        const s0 = toIso(date.value, start.value); let e0 = toIso(date.value, end.value);
        if (e0 <= s0) e0 = new Date(Date.parse(e0) + 86400000).toISOString();// past midnight
        payload = {userIds, startedAt: s0, endedAt: e0};
      } else {
        const total = (Number(hh.value) || 0) * 60 + (Number(mm.value) || 0);
        if (total < 1) throw new Error('Enter the hours and minutes');
        payload = {userIds, minutes: total, startedAt: toIso(date.value, start.value || '08:00')};
      }
      if (note.value.trim()) payload.note = note.value.trim();
      const r = await api('jobs/' + enc(j.id) + '/time', 'POST', payload);
      toast('Time added for ' + r.added + (r.added === 1 ? ' worker' : ' workers')); route();
    };
  }, 'Add time');
}
function editJobTime(j, e) {
  openDrawer('Edit time · ' + e.name, body => {
    const s = new Date(e.startedAt), en = new Date(e.endedAt);
    const date = h('input', {type: 'date', value: localDate(s), required: true});
    const start = h('input', {type: 'time', value: localTime(s), required: true}), end = h('input', {type: 'time', value: localTime(en), required: true});
    body.append(field('Date', date), h('div', {class: 'row2'}, field('Start time', start), field('End time', end)));
    return async () => {
      const s0 = toIso(date.value, start.value); let e0 = toIso(date.value, end.value);
      if (e0 <= s0) e0 = new Date(Date.parse(e0) + 86400000).toISOString();
      await api('time/entries/' + e.id, 'PATCH', {startedAt: s0, endedAt: e0}); toast('Time updated'); route();
    };
  }, 'Save');
}
function assignCrew(j, current) {
  openDrawer('Crew for ' + window.JF.jobLabel(j), async body => {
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
    h('div', {class: 'crew-job-top'}, h('strong', {text: window.JF.jobLabel(j)}), badge('jobs', j.status)),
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
  actions.push(btn('Log my hours', () => entryForm(null, [], j.id), '', 'clock'));
  if (j.status === 'in_progress') actions.push(btn('Mark complete', () => act(async () => { if (!confirm('Mark this job complete?')) return; await api('crew/jobs/' + enc(j.id) + '/status', 'POST', {status: 'completed'}); toast('Job completed — nice work'); route(); }), 'primary', 'check'));
  root.append(crumb('#/', 'My jobs'), h('div', {class: 'detail-head'}, h('div', null, h('h1', {text: window.JF.jobLabel(j)}), h('div', {class: 'meta'}, badge('jobs', j.status), h('span', {text: jobWhen(j)})), j.visits?.length ? h('div', {class: 'cell-sub', text: 'Also: ' + j.visits.map(v => jobWhen({scheduled_start: v.starts_at, scheduled_end: v.ends_at, all_day: v.all_day})).join(' · ')}) : ''), h('div', {class: 'actions'}, ...actions)));
  const tel = j.customer_phone ? h('a', {class: 'btn', href: 'tel:' + j.customer_phone.replace(/[^+0-9]/g, '')}, icon('phone'), h('span', {text: 'Call ' + j.customer_name.split(' ')[0]})) : null;
  const where = j.property_address ? h('a', {class: 'btn', href: mapsLink(j.property_address), target: '_blank', rel: 'noopener'}, icon('pin'), h('span', {text: 'Directions'})) : null;
  const main = h('div', {class: 'stack'},
    j.instructions ? card('Job Description', h('div', {class: 'card-body'}, h('p', {class: 'request-text', text: j.instructions}))) : '',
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
