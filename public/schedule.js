// Schedule & dispatch: week calendar with drag-and-drop, unscheduled tray, crew filter,
// day view with map and suggested route, and recurring job setup. Uses window.JF helpers.
const {h, icon, api, toast, openDrawer, field, select, btn, card, pageHead, PAGES, go, route, emptyState, enc, qs, badge, act, jobWhen, recordForm} = window.JF;
const pad = n => String(n).padStart(2, '0');
const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const parse = v => new Date(/Z$|[+-]\d\d:?\d\d$/.test(v) ? v : v.replace(' ', 'T') + 'Z');
const utcYmd = iso => new Date(iso).toISOString().slice(0, 10);
const firstDay = j => j.all_day ? utcYmd(j.scheduled_start) : ymd(parse(j.scheduled_start));
const lastDay = j => j.all_day ? (j.scheduled_end ? utcYmd(Date.parse(j.scheduled_end) - 86400000) : utcYmd(j.scheduled_start)) : (j.scheduled_end ? ymd(new Date(parse(j.scheduled_end) - 1)) : firstDay(j));
const covers = (j, key) => !!j.scheduled_start && key >= firstDay(j) && key <= lastDay(j);
const time = v => parse(v).toLocaleTimeString(undefined, {hour: 'numeric', minute: '2-digit'});
const initials = s => (s || '').split(', ').map(n => n.split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase()).join(' ');
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
const FREQ = {weekly: 'Every week', biweekly: 'Every 2 weeks', monthly: 'Every month'};

// New start/end when a job is dropped on another day: same time of day (or same UTC dates for all-day jobs), same length.
function moved(j, key) {
  if (j.all_day) {
    const s = Date.parse(j.scheduled_start), len = j.scheduled_end ? Date.parse(j.scheduled_end) - s : 86400000;
    const ns = Date.parse(key + 'T00:00:00Z');
    return {scheduled_start: new Date(ns).toISOString(), scheduled_end: new Date(ns + len).toISOString()};
  }
  const s = parse(j.scheduled_start), len = j.scheduled_end ? parse(j.scheduled_end) - s : 2 * 3600000;
  const [y, m, d] = key.split('-').map(Number), ns = new Date(y, m - 1, d, s.getHours(), s.getMinutes());
  return {scheduled_start: ns.toISOString(), scheduled_end: new Date(ns.getTime() + len).toISOString()};
}
// An extra visit (2, 3…) on the calendar has its own key, so dragging it moves just that visit.
const dragKey = j => j.visit_id ? 'v:' + j.visit_id : j.id;
async function moveJob(j, key) {
  if (j.scheduled_start && firstDay(j) === key) return;
  if (j.visit_id) {
    const before = {starts_at: j.scheduled_start, ends_at: j.scheduled_end}, next = moved(j, key);
    await api('jobs/' + enc(j.id) + '/visits/' + enc(j.visit_id), 'POST', {starts_at: next.scheduled_start, ends_at: next.scheduled_end});
    route();
    return toast('Visit ' + j.visit_no + ' moved to ' + new Date(key + 'T12:00').toLocaleDateString(undefined, {weekday: 'short', month: 'short', day: 'numeric'}), false,
      {label: 'Undo', run: () => act(async () => { await api('jobs/' + enc(j.id) + '/visits/' + enc(j.visit_id), 'POST', before); route(); })});
  }
  const before = j.scheduled_start ? {scheduled_start: j.scheduled_start, scheduled_end: j.scheduled_end} : null;
  let next;
  if (j.scheduled_start) { next = moved(j, key); if (j.status === 'unscheduled') next.status = 'scheduled'; }
  else { const [y, m, d] = key.split('-').map(Number), s = new Date(y, m - 1, d, 9); next = {scheduled_start: s.toISOString(), scheduled_end: new Date(s.getTime() + 2 * 3600000).toISOString(), status: 'scheduled'}; }
  await api('jobs/' + enc(j.id), 'PATCH', next);
  route();
  toast(j.scheduled_start ? 'Moved to ' + new Date(key + 'T12:00').toLocaleDateString(undefined, {weekday: 'short', month: 'short', day: 'numeric'}) : 'Scheduled at 9:00 AM — open the job to change the time', false,
    {label: 'Undo', run: () => act(async () => { await api('jobs/' + enc(j.id), 'PATCH', before ? {...before, status: j.status} : {scheduled_start: null, scheduled_end: null, status: 'unscheduled'}); route(); })});
}

PAGES.schedule = async (root, id, params) => {
  const view = params.get('view') === 'day' ? 'day' : 'week';
  const who = params.get('crew') || '';
  const members = await api('team/members').catch(() => []);
  const link = o => '#/schedule?' + qs({view, crew: who, week: params.get('week'), day: params.get('day'), mode: params.get('mode'), ...o});
  const crewSel = select(members.map(m => [m.id, m.name]), who, 'Everyone');
  crewSel.onchange = () => { location.hash = link({crew: crewSel.value}); };
  const tabs = h('div', {class: 'seg'}, h('a', {href: link({view: 'day'}), class: view === 'day' ? 'on' : '', text: 'Day'}), h('a', {href: link({view: 'week'}), class: view === 'week' ? 'on' : '', text: 'Week'}), h('a', {href: link({view: 'month'}), text: 'Month'}), h('a', {href: link({view: 'dispatch'}), text: 'Dispatch'}));
  if (view === 'day') return dayView(root, params, {tabs, crewSel, who, link});

  const base = params.get('week') ? new Date(params.get('week') + 'T00:00:00') : new Date();
  const start = new Date(base.getFullYear(), base.getMonth(), base.getDate() - ((base.getDay() + 6) % 7));
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7);
  const shift = n => link({week: ymd(new Date(start.getFullYear(), start.getMonth(), start.getDate() + n))});
  const [all, unscheduled] = await Promise.all([api('jobs?' + qs({visits: 1, scheduled_start_from: new Date(start - 7 * 86400000).toISOString(), scheduled_start_to: new Date(end.getTime() + 86400000).toISOString(), limit: 100})), api('jobs?' + qs({status: 'unscheduled', limit: 50})).then(r => r.filter(j => !j.scheduled_start))]);
  const [crews, conflicts] = await Promise.all([api('crews').catch(() => []), api('schedule/conflicts?' + qs({from: start.toISOString(), to: end.toISOString()})).catch(() => ({}))]);
  const crewColor = Object.fromEntries(crews.map(c => [c.id, c.color]));
  const mine = j => !who || (j.crew_ids || '').split(',').includes(who);
  const jobs = all.filter(mine), byId = Object.fromEntries([...all, ...unscheduled].map(j => [dragKey(j), j]));
  const label = start.toLocaleDateString(undefined, {month: 'short', day: 'numeric'}) + ' – ' + new Date(end - 86400000).toLocaleDateString(undefined, {month: 'short', day: 'numeric', year: 'numeric'});
  root.append(pageHead('Schedule', label, tabs, crewSel,
    h('a', {class: 'btn', href: link({week: ''}), text: 'Today'}), h('a', {class: 'icon-btn', href: shift(-7), 'aria-label': 'Previous week'}, icon('left')), h('a', {class: 'icon-btn', href: shift(7), 'aria-label': 'Next week'}, icon('right')),
    h('a', {class: 'btn', href: '#/schedule?view=crews', text: 'Crews'}), h('a', {class: 'btn', href: '#/schedule?view=timeoff', text: 'Time off'}),
    btn('New job', () => recordForm('jobs', null, {}, x => go('jobs/' + enc(x))), 'primary', 'plus')));
  const week = h('div', {class: 'week'}), today = ymd(new Date());
  for (let i = 0; i < 7; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i), key = ymd(d);
    const dayJobs = jobs.filter(j => j.status !== 'cancelled' && covers(j, key)).sort((a, b) => (b.all_day || 0) - (a.all_day || 0) || a.scheduled_start.localeCompare(b.scheduled_start));
    const when = j => j.all_day ? 'All day' : firstDay(j) === key ? time(j.scheduled_start) : 'Cont.';
    const at9 = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 9).toISOString();
    const body = h('div', {class: 'day-body'}, ...dayJobs.map(j => h('a', {class: 'event s-' + j.status + (j.all_day ? ' all-day' : '') + (conflicts[j.id] ? ' conflict' : ''), style: j.crew_id && crewColor[j.crew_id] ? '--crew:' + crewColor[j.crew_id] : null, href: '#/jobs/' + enc(j.id), draggable: firstDay(j) === key ? 'true' : 'false', 'data-id': dragKey(j), title: conflicts[j.id] ? '⚠ ' + conflicts[j.id].map(c => c.name + ': ' + c.detail).join('; ') : 'Drag to another day to move it'},
      conflicts[j.id] ? h('span', {class: 'event-warn', text: '⚠ Conflict'}) : null,
      h('b', {text: when(j) + ' · ' + window.JF.jobLabel(j)}), j.crew_names ? h('span', {class: 'event-crew', text: initials(j.crew_names)}) : null, j.series_id ? h('span', {class: 'event-repeat', title: 'Recurring', text: '↻'}) : null)));
    body.addEventListener('dragover', e => { e.preventDefault(); body.classList.add('drop'); });
    body.addEventListener('dragleave', () => body.classList.remove('drop'));
    body.addEventListener('drop', e => { e.preventDefault(); body.classList.remove('drop'); const j = byId[e.dataTransfer.getData('text/plain')]; if (j) act(() => moveJob(j, key)); });
    week.append(h('div', {class: 'day' + (key === today ? ' today' : '') + (i > 4 ? ' weekend' : '')},
      h('div', {class: 'day-head'}, h('a', {class: 'day-link', href: link({view: 'day', day: key}), title: 'Day view & route'}, h('span', {text: d.toLocaleDateString(undefined, {weekday: 'short'})}), h('strong', {text: String(d.getDate())})), h('button', {class: 'day-add', type: 'button', 'aria-label': 'New job on ' + d.toLocaleDateString(), title: 'New job on this day', onclick: () => recordForm('jobs', null, {scheduled_start: at9}, x => go('jobs/' + enc(x)))}, icon('plus'))),
      body));
  }
  week.addEventListener('dragstart', e => { const a = e.target.closest?.('[data-id]'); if (a) { e.dataTransfer.setData('text/plain', a.dataset.id); e.dataTransfer.effectAllowed = 'move'; } });
  const grid = h('div', {class: 'sched-grid'}, h('div', {class: 'card'}, week));
  const tray = h('div', {class: 'card tray'}, h('div', {class: 'card-head'}, h('h3', {text: 'Unscheduled'}), h('span', {class: 'cell-sub', text: unscheduled.length ? 'Drag onto a day' : ''})),
    unscheduled.length ? h('ul', {class: 'list-plain'}, ...unscheduled.map(j => h('li', {draggable: 'true', 'data-id': j.id, class: 'tray-item'}, h('a', {href: '#/jobs/' + enc(j.id)}, h('div', {class: 'cell-main', text: window.JF.jobLabel(j)}), h('div', {class: 'cell-sub', text: j.property_address || ''})), btn('Schedule', () => recordForm('jobs', j), 'sm', 'calendar'))))
      : h('div', {class: 'empty', text: 'Every job has a date.'}));
  tray.addEventListener('dragstart', e => { const li = e.target.closest?.('[data-id]'); if (li) e.dataTransfer.setData('text/plain', li.dataset.id); });
  grid.append(tray);
  root.append(grid, h('p', {class: 'cell-sub sched-hint', text: 'Tip: drag a job to another day to move it (on a computer). On a phone, open the job and tap Edit. Click a date for that day’s route.'}));
};

/* ---------- Day view: list + map + route ---------- */
async function dayView(root, params, {tabs, crewSel, who, link}) {
  const key = params.get('day') || ymd(new Date());
  const [y, m, d] = key.split('-').map(Number), from = new Date(y, m - 1, d), to = new Date(y, m - 1, d + 1);
  const mode = params.get('mode') === 'times' ? 'times' : '';
  const r = await api('schedule/route?' + qs({from: from.toISOString(), to: to.toISOString(), user_id: who, mode: mode || null}));
  const shift = n => link({day: ymd(new Date(y, m - 1, d + n))});
  root.append(pageHead('Schedule', from.toLocaleDateString(undefined, {weekday: 'long', month: 'long', day: 'numeric'}), tabs, crewSel,
    h('a', {class: 'btn', href: link({day: ''}), text: 'Today'}), h('a', {class: 'icon-btn', href: shift(-1), 'aria-label': 'Previous day'}, icon('left')), h('a', {class: 'icon-btn', href: shift(1), 'aria-label': 'Next day'}, icon('right'))));
  if (!r.jobs.length) { root.append(h('div', {class: 'card'}, emptyState('Nothing scheduled', 'No jobs on this day' + (who ? ' for this person.' : '.')))); return; }
  const order = r.suggested, pos = Object.fromEntries(order.map((id, i) => [id, i + 1]));
  const list = h('ol', {class: 'route-list'}, ...r.jobs.map(j => h('li', null,
    h('span', {class: 'route-num' + (pos[j.id] ? '' : ' none'), text: pos[j.id] || '?'}),
    h('a', {href: '#/jobs/' + enc(j.id), class: 'grow'}, h('div', {class: 'cell-main', text: (j.all_day ? 'All day' : time(j.scheduled_start)) + ' · ' + window.JF.jobLabel(j)}), h('div', {class: 'cell-sub', text: [j.customer_name, j.address, j.crew_names ? 'Crew: ' + j.crew_names : null].filter(Boolean).join(' · ')})),
    badge('jobs', j.status))));
  const summary = h('div', {class: 'card-body route-summary'},
    h('div', null, h('strong', {text: order.length + ' stop' + (order.length === 1 ? '' : 's')}), h('span', {class: 'cell-sub', text: ' · about ' + r.estimatedMiles + ' miles, ' + (r.estimatedDriveMinutes >= 60 ? Math.floor(r.estimatedDriveMinutes / 60) + ' h ' : '') + (r.estimatedDriveMinutes % 60) + ' min driving (estimate)'})),
    h('div', {class: 'seg small'}, h('a', {href: link({view: 'day', day: key, mode: ''}), class: mode ? '' : 'on', text: 'Shortest drive'}), h('a', {href: link({view: 'day', day: key, mode: 'times'}), class: mode ? 'on' : '', text: 'Appointment order'})),
    r.mapsUrl ? h('a', {class: 'btn primary', href: r.mapsUrl, target: '_blank', rel: 'noopener'}, icon('pin'), h('span', {text: 'Open route in Google Maps'})) : null);
  const notes = [r.note, r.missing.length ? r.missing.length + ' job' + (r.missing.length === 1 ? '' : 's') + ' couldn’t be placed on the map (' + r.missing.map(x => x.address ? x.title : x.title + ': no address').join(', ') + '). Check the address spelling.' : null].filter(Boolean);
  const mapBox = h('div', {class: 'route-map', role: 'img', 'aria-label': 'Map of today’s stops'});
  root.append(h('div', {class: 'grid detail'},
    h('div', {class: 'stack'}, card('Suggested order', h('div', null, summary, ...notes.map(n => h('div', {class: 'note warn', text: n})), list))),
    h('div', {class: 'stack'}, h('div', {class: 'card map-card'}, mapBox, h('div', {class: 'map-attrib'}, '© ', h('a', {href: 'https://www.openstreetmap.org/copyright', target: '_blank', rel: 'noopener', text: 'OpenStreetMap'}), ' contributors')))));
  drawMap(mapBox, r).catch(e => { mapBox.replaceChildren(h('div', {class: 'empty', text: 'Map unavailable: ' + e.message})); });
}
let leaflet;
function loadLeaflet() {
  return leaflet ??= new Promise((resolve, reject) => {
    document.head.append(h('link', {rel: 'stylesheet', href: '/leaflet.css'}));
    const s = h('script', {src: '/leaflet.js'}); s.onload = () => resolve(window.L); s.onerror = () => reject(new Error('could not load')); document.head.append(s);
  });
}
async function drawMap(box, r) {
  const L = await loadLeaflet();
  const map = L.map(box, {scrollWheelZoom: false, attributionControl: false});
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {maxZoom: 19, referrerPolicy: 'strict-origin-when-cross-origin'}).addTo(map);
  const pts = [], byId = Object.fromEntries(r.jobs.map(j => [j.id, j]));
  const pin = (label, cls) => L.divIcon({className: 'map-pin ' + cls, html: '<span>' + label + '</span>', iconSize: [28, 28], iconAnchor: [14, 28]});
  if (r.start) { L.marker([r.start.lat, r.start.lon], {icon: pin('★', 'shop'), title: 'Shop: ' + r.start.address}).addTo(map); pts.push([r.start.lat, r.start.lon]); }
  r.suggested.forEach((id, i) => { const j = byId[id]; L.marker([j.lat, j.lon], {icon: pin(String(i + 1), 'stop'), title: window.JF.jobLabel(j) + ' — ' + j.address}).addTo(map).on('click', () => go('jobs/' + enc(j.id))); pts.push([j.lat, j.lon]); });
  if (r.start && pts.length > 1) pts.push(pts[0]);
  if (pts.length > 1) L.polyline(pts, {color: '#b8923a', weight: 3, opacity: .8, dashArray: '6 6'}).addTo(map);
  if (pts.length) map.fitBounds(pts, {padding: [36, 36], maxZoom: 14}); else map.setView([43.13, -77.44], 10);
}

/* ---------- Recurring jobs on the job page ---------- */
export async function seriesCard(j, side) {
  if (j.series_id) {
    const s = await api('series/' + j.series_id);
    const what = (s.schedule || FREQ[s.frequency]) + (s.all_day ? ', all day' : ' at ' + new Date('2000-01-01T' + s.time_of_day).toLocaleTimeString(undefined, {hour: 'numeric', minute: '2-digit'})) + (s.until_date ? ' until ' + new Date(s.until_date + 'T12:00').toLocaleDateString() : '');
    side.prepend(card('Recurring', h('div', {class: 'card-body'}, h('p', {text: s.active ? what : 'Stopped. No more visits are created.'}), h('p', {class: 'cell-sub', text: s.visits + ' visits so far · new visits are added about 8 weeks ahead'})),
      s.active ? btn('Stop repeating', () => stopSeries(s), 'sm danger') : null));
  } else if (j.scheduled_start && ['scheduled', 'unscheduled'].includes(j.status)) {
    side.append(card('Repeat this job', h('div', {class: 'card-body'}, h('p', {class: 'cell-sub', text: 'For regular pickups or cleanouts. Visits are created as normal jobs with the same client, crew and price.'})), btn('Make recurring', () => seriesForm(j), 'sm')));
  }
}
function seriesForm(j) {
  openDrawer('Make “' + window.JF.jobLabel(j) + '” recurring', async body => {
    const allDay = !!j.all_day, s = parse(j.scheduled_start);
    const startDate = allDay ? utcYmd(j.scheduled_start) : ymd(s);
    const freq = select([...Object.entries(FREQ), ['custom', 'Custom…']], 'weekly', 'How often');
    const every = h('input', {type: 'number', min: '1', max: '52', value: '1', step: '1'}), unit = select([['week', 'weeks'], ['day', 'days'], ['month', 'months']], 'week');
    const W = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], dow0 = (allDay ? new Date(startDate + 'T00:00:00Z').getUTCDay() : s.getDay());
    const days = W.map((n, i) => h('label', {class: 'chip-check'}, h('input', {type: 'checkbox', value: String(i), checked: i === dow0}), h('span', {text: n})));
    const nth = select([['', 'On the same date each month'], ['1', 'On the 1st'], ['2', 'On the 2nd'], ['3', 'On the 3rd'], ['4', 'On the 4th'], ['-1', 'On the last']], '');
    const wday = select(W.map((n, i) => [String(i), n]), String(dow0));
    const weekRow = h('div', {class: 'chip-row'}, ...days), monthRow = h('div', {class: 'row2'}, field('Day of month', nth), field('Weekday', wday));
    const custom = h('div', {class: 'stack', hidden: true}, h('div', {class: 'row2'}, field('Every', every), field('Unit', unit)), weekRow, monthRow);
    const sync = () => { custom.hidden = freq.value !== 'custom'; weekRow.hidden = unit.value !== 'week'; monthRow.hidden = unit.value !== 'month'; wday.disabled = !nth.value; };
    freq.onchange = unit.onchange = nth.onchange = sync; sync();
    const crews = await api('crews').catch(() => []);
    const crewSel = select(crews.map(c => [c.id, c.name + ' (' + c.members.map(m => m.name).join(', ') + ')']), '', 'No crew (keep this job’s people)');
    const until = h('input', {type: 'date', min: startDate});
    const dur = allDay ? null : Math.max(15, Math.round(((j.scheduled_end ? parse(j.scheduled_end) : new Date(s.getTime() + 7200000)) - s) / 60000));
    const crew = await api('jobs/' + enc(j.id) + '/crew');
    body.append(h('p', {class: 'muted', text: 'Starting ' + jobWhen(j) + '. This job becomes the first visit.'}), field('Repeat', freq), custom, crews.length ? field('Book a crew on every visit', crewSel) : '', field('End date (optional)', until, 'Leave empty to keep going until you stop it.'),
      h('div', {class: 'note', text: (j.quote_id ? 'Each visit is billed at the linked quote total.' : 'Tip: link an approved quote to the job first if each visit has a fixed price, so visits can be invoiced in one click.') + (crew.length ? ' Crew on every visit: ' + crew.map(c => c.name).join(', ') + '.' : '') + ' Clients don’t get a "booked" text for each visit; day-before reminders still go out if turned on.'}));
    return async () => {
      const r = await api('series', 'POST', {customer_id: j.customer_id, property_id: j.property_id, quote_id: j.quote_id, title: j.title, frequency: freq.value === 'custom' ? 'weekly' : freq.value, rule: freq.value === 'custom' ? {every: Number(every.value) || 1, unit: unit.value, weekdays: days.map(l => l.querySelector('input')).filter(x => x.checked).map(x => Number(x.value)), ...(unit.value === 'month' && nth.value ? {nth: Number(nth.value), weekday: Number(wday.value)} : {})} : null, crew_id: crewSel.value || null, start_date: startDate, time_of_day: allDay ? null : pad(s.getHours()) + ':' + pad(s.getMinutes()), duration_minutes: dur, all_day: allDay, until_date: until.value || null, tz: TZ, crew: crew.map(c => c.id), from_job_id: j.id});
      toast(r.created + ' upcoming visits added'); route();
    };
  }, 'Make recurring');
}
function stopSeries(s) {
  openDrawer('Stop repeating', body => {
    const rm = h('input', {type: 'checkbox', checked: true});
    body.append(h('p', {text: 'No new visits will be created for “' + s.title + '”.'}), h('label', {class: 'field check'}, rm, h('span', {text: 'Also cancel upcoming visits that haven’t started (visits with time, costs or an invoice are kept)'})));
    return async () => { const r = await api('series/' + s.id + '/stop', 'POST', {removeFuture: rm.checked}); toast('Stopped' + (r.removed ? ' · ' + r.removed + ' upcoming visits cancelled' : '')); route(); };
  }, 'Stop');
}
window.JFSchedule = {seriesCard};
