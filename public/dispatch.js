// Schedule extras: month view, dispatch board (who's free, unassigned jobs, one-tap crew booking), named crews,
// time off, the job page crew/conflict card and time-off requests for crew members. Uses window.JF helpers.
const {h, icon, api, toast, openDrawer, field, select, btn, card, pageHead, PAGES, go, route, emptyState, enc, qs, act} = window.JF;
const me = () => window.JF.me();
const isCrew = () => me()?.role !== 'owner' && me()?.access === 'crew';
const pad = n => String(n).padStart(2, '0');
const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const time = v => new Date(v).toLocaleTimeString(undefined, {hour: 'numeric', minute: '2-digit'});
const dayKey = j => j.all_day ? new Date(j.scheduled_start).toISOString().slice(0, 10) : ymd(new Date(j.scheduled_start));
const STATUS = {free: ['Free', 'b-green'], busy: ['Booked', 'b-blue'], full: ['Full day', 'b-amber'], off: ['Off', 'b-gray']};
const fmtDay = d => new Date(d + 'T12:00').toLocaleDateString(undefined, {weekday: 'short', month: 'short', day: 'numeric'});
const seg = (view, link) => h('div', {class: 'seg'}, ...[['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['dispatch', 'Dispatch']].map(([v, l]) => h('a', {href: link({view: v}), class: view === v ? 'on' : '', text: l})));
async function jobsBetween(from, to) {
  const out = [];
  for (let off = 0; off < 500; off += 100) {
    const page = await api('jobs?' + qs({visits: 1, scheduled_start_from: from.toISOString(), scheduled_start_to: to.toISOString(), limit: 100, offset: off}));
    out.push(...page); if (page.length < 100) break;
  }
  return out;
}

const baseSchedule = PAGES.schedule;
PAGES.schedule = async (root, id, params) => {
  const view = params.get('view');
  const link = o => '#/schedule?' + qs({view, crew: params.get('crew'), day: params.get('day'), month: params.get('month'), ...o});
  if (view === 'month') return monthView(root, params, link);
  if (view === 'dispatch') return dispatchView(root, params, link);
  if (view === 'crews') return crewsView(root);
  if (view === 'timeoff') return timeOffView(root);
  return baseSchedule(root, id, params);
};

/* ---------- Month ---------- */
async function monthView(root, params, link) {
  const base = params.get('month') ? new Date(params.get('month') + '-01T00:00:00') : new Date();
  const first = new Date(base.getFullYear(), base.getMonth(), 1), gridStart = new Date(first.getFullYear(), first.getMonth(), 1 - ((first.getDay() + 6) % 7));
  const gridEnd = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + 42);
  const [jobs, crews, off] = await Promise.all([jobsBetween(gridStart, gridEnd), api('crews').catch(() => []), api('time-off?' + qs({from: ymd(gridStart), to: ymd(gridEnd)})).catch(() => [])]);
  const color = Object.fromEntries(crews.map(c => [c.id, c.color]));
  const shift = n => link({month: ymd(new Date(first.getFullYear(), first.getMonth() + n, 1)).slice(0, 7)});
  root.append(pageHead('Schedule', first.toLocaleDateString(undefined, {month: 'long', year: 'numeric'}), seg('month', link),
    h('a', {class: 'btn', href: link({month: ''}), text: 'Today'}), h('a', {class: 'icon-btn', href: shift(-1), 'aria-label': 'Previous month'}, icon('left')), h('a', {class: 'icon-btn', href: shift(1), 'aria-label': 'Next month'}, icon('right'))));
  const grid = h('div', {class: 'month', role: 'grid'}, ...['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => h('div', {class: 'month-dow', text: d})));
  const today = ymd(new Date());
  for (let i = 0; i < 42; i++) {
    const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i), key = ymd(d);
    const list = jobs.filter(j => j.status !== 'cancelled' && j.scheduled_start && dayKey(j) === key).sort((a, b) => String(a.scheduled_start).localeCompare(String(b.scheduled_start)));
    const away = off.filter(t => t.status === 'approved' && t.start_date <= key && t.end_date >= key);
    grid.append(h('div', {class: 'month-day' + (d.getMonth() !== first.getMonth() ? ' other' : '') + (key === today ? ' today' : ''), role: 'gridcell'},
      h('a', {class: 'month-num', href: link({view: 'day', day: key}), text: String(d.getDate()), 'aria-label': fmtDay(key) + ', ' + list.length + ' jobs'}),
      ...list.slice(0, 3).map(j => h('a', {class: 'month-job s-' + j.status, href: '#/jobs/' + enc(j.id), style: j.crew_id && color[j.crew_id] ? '--crew:' + color[j.crew_id] : null, text: (j.all_day ? '' : time(j.scheduled_start) + ' ') + window.JF.jobLabel(j)})),
      list.length > 3 ? h('a', {class: 'month-more', href: link({view: 'day', day: key}), text: '+' + (list.length - 3) + ' more'}) : '',
      away.length ? h('span', {class: 'month-off', title: away.map(t => t.name + ' off').join(', '), text: away.length + ' off'}) : ''));
  }
  root.append(h('div', {class: 'card month-card'}, grid));
}

/* ---------- Dispatch board ---------- */
async function dispatchView(root, params, link) {
  const key = params.get('day') || ymd(new Date());
  const [y, m, d] = key.split('-').map(Number), from = new Date(y, m - 1, d), to = new Date(y, m - 1, d + 1);
  const [people, jobs, crews] = await Promise.all([api('schedule/availability?' + qs({date: key})), jobsBetween(new Date(from - 86400000), new Date(to.getTime() + 86400000)), api('crews').catch(() => [])]);
  const today = jobs.filter(j => j.status !== 'cancelled' && dayKey(j) === key).sort((a, b) => String(a.scheduled_start).localeCompare(String(b.scheduled_start)));
  const shift = n => link({day: ymd(new Date(y, m - 1, d + n))});
  root.append(pageHead('Dispatch', from.toLocaleDateString(undefined, {weekday: 'long', month: 'long', day: 'numeric'}), seg('dispatch', link),
    h('a', {class: 'btn', href: link({day: ''}), text: 'Today'}), h('a', {class: 'icon-btn', href: shift(-1), 'aria-label': 'Previous day'}, icon('left')), h('a', {class: 'icon-btn', href: shift(1), 'aria-label': 'Next day'}, icon('right'))));
  const assign = j => {
    const opts = [...crews.map(c => ['crew:' + c.id, c.name + ' (crew)']), ...people.filter(p => p.status !== 'off').map(p => ['user:' + p.id, p.name + ' · ' + STATUS[p.status][0]])];
    const sel = select(opts, '', j.crew_names ? 'Change crew…' : 'Assign…');
    sel.setAttribute('aria-label', 'Assign crew to ' + window.JF.jobLabel(j));
    sel.onchange = () => act(async () => {
      const [kind, id] = sel.value.split(':');
      const r = await api('jobs/' + enc(j.id) + '/assign-crew', 'POST', kind === 'crew' ? {crewId: id} : {crewId: null, extraUserIds: [id]});
      toast(r.conflicts.length ? '⚠ ' + r.conflicts.map(c => c.name + ': ' + c.detail).join('; ') : 'Assigned', !!r.conflicts.length); route();
    });
    return sel;
  };
  const jobRow = j => h('li', {class: 'dispatch-job'}, h('div', {class: 'grow'}, h('a', {href: '#/jobs/' + enc(j.id), class: 'cell-main', text: (j.all_day ? 'All day' : time(j.scheduled_start)) + ' · ' + window.JF.jobLabel(j)}),
    h('div', {class: 'cell-sub', text: [j.property_address, j.crew_names ? 'Crew: ' + j.crew_names : null].filter(Boolean).join(' · ')})), assign(j));
  const unassigned = today.filter(j => !j.crew_names), assigned = today.filter(j => j.crew_names);
  const team = people.length ? h('ul', {class: 'list-plain'}, ...people.map(p => h('li', {class: 'dispatch-person'}, h('span', {class: 'person'}, window.JF.initials(p.name), h('span', null, h('div', {class: 'cell-main', text: p.name}), h('div', {class: 'cell-sub', text: p.timeOff ? (p.timeOff.status === 'requested' ? 'Asked for the day off' : 'Off' + (p.timeOff.reason ? ' · ' + p.timeOff.reason : '')) : p.jobs.length ? p.jobs.map(x => (x.start ? time(x.start) + ' ' : '') + x.title).join(' · ') : 'Nothing booked'}))),
    h('span', {class: 'badge ' + STATUS[p.status][1], text: STATUS[p.status][0] + (p.hours ? ' · ' + p.hours + ' h' : '')}))))
    : emptyState('No crew yet', 'Add crew members under Settings → Team.');
  root.append(h('div', {class: 'grid detail'},
    h('div', {class: 'stack'}, card('Needs a crew · ' + unassigned.length, unassigned.length ? h('ul', {class: 'list-plain'}, ...unassigned.map(jobRow)) : h('p', {class: 'card-body cell-sub', text: 'Every job today has a crew.'})),
      card('Booked · ' + assigned.length, assigned.length ? h('ul', {class: 'list-plain'}, ...assigned.map(jobRow)) : h('p', {class: 'card-body cell-sub', text: 'Nothing booked yet.'}))),
    h('div', {class: 'stack'}, card('Team today', team, h('a', {class: 'btn sm', href: '#/schedule?view=timeoff', text: 'Time off'})))));
}

/* ---------- Crews ---------- */
async function crewsView(root) {
  const [crews, members] = await Promise.all([api('crews?all=1'), api('team/members')]);
  root.append(pageHead('Crews', 'Named teams you can book on a job in one tap.', h('a', {class: 'btn', href: '#/schedule', text: 'Back to schedule'}), btn('New crew', () => crewForm(null, members), 'primary', 'plus')));
  root.append(card('Crews', crews.length ? h('ul', {class: 'list-plain'}, ...crews.map(c => h('li', {class: c.active ? '' : 'muted'}, h('span', {class: 'crew-dot', style: '--crew:' + c.color}), h('div', {class: 'grow'}, h('div', {class: 'cell-main', text: c.name + (c.active ? '' : ' (retired)')}), h('div', {class: 'cell-sub', text: c.members.map(m => m.name).join(', ') || 'No members'})), btn('Edit', () => crewForm(c, members), 'sm'))))
    : emptyState('No crews yet', 'Group people who usually work together (e.g. “Truck 1 crew”), then book the whole crew on a job.', btn('New crew', () => crewForm(null, members), 'sm', 'plus'))));
}
function crewForm(c, members) {
  openDrawer(c ? 'Edit crew' : 'New crew', body => {
    const name = h('input', {value: c?.name || '', maxLength: 60, required: true, placeholder: 'e.g. Truck 1 crew'});
    const color = h('input', {type: 'color', value: c?.color || '#c9a24a'});
    const ids = new Set((c?.members || []).map(m => m.id));
    const boxes = members.map(m => { const i = h('input', {type: 'checkbox', value: m.id, checked: ids.has(m.id)}); return [i, h('label', {class: 'check-inline'}, i, h('span', {text: m.name}))]; });
    const active = h('input', {type: 'checkbox', checked: c ? !!c.active : true});
    body.append(h('div', {class: 'row2'}, field('Name', name), field('Color on the calendar', color)), h('div', {class: 'field'}, h('label', {text: 'Members'}), h('div', {class: 'check-list'}, ...boxes.map(b => b[1]))), c ? h('label', {class: 'check-inline'}, active, h('span', {text: 'In use'})) : '');
    return async () => { await api('crews' + (c ? '/' + c.id : ''), c ? 'PATCH' : 'POST', {name: name.value, color: color.value, userIds: boxes.filter(b => b[0].checked).map(b => b[0].value), active: active.checked}); toast('Crew saved'); route(); };
  }, 'Save');
}

/* ---------- Time off ---------- */
async function timeOffView(root) {
  const [list, members] = await Promise.all([api('time-off'), isCrew() ? [] : api('team/members')]);
  root.append(pageHead('Time off', 'Days people aren’t available. Jobs booked on those days are flagged.', h('a', {class: 'btn', href: '#/schedule', text: 'Back to schedule'}), btn(isCrew() ? 'Request time off' : 'Add time off', () => timeOffForm(members), 'primary', 'plus')));
  const pending = list.filter(t => t.status === 'requested'), rest = list.filter(t => t.status !== 'requested');
  const row = t => h('li', null, h('div', {class: 'grow'}, h('div', {class: 'cell-main', text: t.name + ' · ' + fmtDay(t.start_date) + (t.end_date !== t.start_date ? ' – ' + fmtDay(t.end_date) : '')}), h('div', {class: 'cell-sub', text: t.reason || ''})),
    t.status === 'requested' && !isCrew() ? h('div', {class: 'actions'}, btn('Approve', () => act(async () => { await api('time-off/' + t.id, 'POST', {status: 'approved'}); toast('Approved'); route(); }), 'sm primary'), btn('Decline', () => act(async () => { await api('time-off/' + t.id, 'POST', {status: 'declined'}); toast('Declined'); route(); }), 'sm')) : h('span', {class: 'badge ' + ({approved: 'b-green', declined: 'b-gray', requested: 'b-amber'})[t.status], text: t.status === 'requested' ? 'Waiting for approval' : t.status[0].toUpperCase() + t.status.slice(1)}),
    !isCrew() || t.status === 'requested' ? btn('Remove', () => act(async () => { await api('time-off/' + t.id + '/delete', 'POST', {}); toast('Removed'); route(); }), 'sm ghost') : '');
  if (pending.length) root.append(card('Waiting for approval', h('ul', {class: 'list-plain'}, ...pending.map(row))));
  const c = card('Upcoming & recent', rest.length ? h('ul', {class: 'list-plain'}, ...rest.map(row)) : emptyState('No time off', 'Nothing booked.'));
  c.style.marginTop = '18px'; root.append(c);
}
function timeOffForm(members) {
  openDrawer(isCrew() ? 'Request time off' : 'Add time off', body => {
    const who = isCrew() ? null : select(members.map(m => [m.id, m.name]), '', 'Who');
    const today = ymd(new Date());
    const a = h('input', {type: 'date', value: today, required: true}), b = h('input', {type: 'date', value: today, required: true}), why = h('input', {maxLength: 200, placeholder: 'Optional'});
    a.onchange = () => { if (b.value < a.value) b.value = a.value; };
    body.append(...(who ? [field('Team member', who)] : []), h('div', {class: 'row2'}, field('First day', a), field('Last day', b)), field('Reason', why));
    return async () => {
      if (who && !who.value) throw new Error('Choose who');
      const r = await api('time-off', 'POST', {userId: who?.value, start_date: a.value, end_date: b.value, reason: why.value});
      toast(r.status === 'requested' ? 'Request sent' : r.conflicts?.length ? '⚠ Added — they’re booked on ' + r.conflicts.length + ' job' + (r.conflicts.length === 1 ? '' : 's') + ' then' : 'Time off added', !!r.conflicts?.length); route();
    };
  }, isCrew() ? 'Send request' : 'Add');
}

/* ---------- Job page: book a crew, see conflicts ---------- */
async function jobCards(j, main, side) {
  if (isCrew() || ['completed', 'cancelled'].includes(j.status)) return;
  const [crews, conflicts] = await Promise.all([api('crews').catch(() => []), api('jobs/' + enc(j.id) + '/conflicts').catch(() => [])]);
  const parts = [];
  if (conflicts.length) parts.push(h('div', {class: 'note warn'}, h('strong', {text: 'Scheduling conflict'}), h('ul', null, ...conflicts.map(c => h('li', {text: c.name + ': ' + c.detail})))));
  if (crews.length) {
    const sel = select(crews.map(c => [c.id, c.name + ' (' + c.members.map(m => m.name).join(', ') + ')']), j.crew_id || '', 'Choose a crew');
    sel.onchange = () => act(async () => { if (!sel.value) return; const r = await api('jobs/' + enc(j.id) + '/assign-crew', 'POST', {crewId: sel.value}); toast(r.conflicts.length ? '⚠ Booked, but ' + r.conflicts.map(c => c.name + ' ' + c.detail.toLowerCase()).join('; ') : 'Crew booked', !!r.conflicts.length); route(); });
    parts.push(field('Book a whole crew', sel, 'Replaces who’s on the job with the crew’s members.'));
  }
  if (!parts.length) return;
  side.prepend(card('Crew & availability', h('div', {class: 'card-body stack'}, ...parts)));
}

/* ---------- Crew members: request time off from their timesheet page ---------- */
const baseTime = PAGES.time;
PAGES.time = async (root, id, params) => {
  await baseTime(root, id, params);
  if (!isCrew()) return;
  const list = await api('time-off').catch(() => []);
  const upcoming = list.filter(t => t.end_date >= ymd(new Date()));
  const c = card('Time off', upcoming.length ? h('ul', {class: 'list-plain'}, ...upcoming.map(t => h('li', null, h('span', {class: 'grow', text: fmtDay(t.start_date) + (t.end_date !== t.start_date ? ' – ' + fmtDay(t.end_date) : '')}), h('span', {class: 'badge ' + ({approved: 'b-green', declined: 'b-gray', requested: 'b-amber'})[t.status], text: t.status === 'requested' ? 'Waiting' : t.status[0].toUpperCase() + t.status.slice(1)})))) : h('p', {class: 'card-body cell-sub', text: 'No time off booked.'}),
    btn('Request time off', () => timeOffForm([]), 'sm', 'plus'));
  c.style.marginTop = '18px'; root.append(c);
};

window.JFDispatch = {jobCards};
void go;
