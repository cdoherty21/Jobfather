// Communications: browser phone (Twilio Voice SDK), Communications center, client/job shortcuts and Phone settings.
const J = window.JF;
const {h, icon, api, toast, openDrawer, closeDrawer, field, select, btn, card, props, two, initials, pageHead, PAGES, SETTINGS, go, route, fmtDate, fmtDateTime, money, recordForm, emptyState, simpleForm, copyRow, statusBadge, steps, ext, enc, qs, shortId, clientPicker, badge, act, intCard} = J;

Object.assign(J.ICONS, {
  message: 'M21 12a8 8 0 0 1-11.6 7.1L4 21l1.9-5.4A8 8 0 1 1 21 12z',
  voicemail: 'M6.5 16a4.5 4.5 0 1 1 0-9 4.5 4.5 0 0 1 0 9zM17.5 16a4.5 4.5 0 1 1 0-9 4.5 4.5 0 0 1 0 9zM6.5 16h11',
  mic: 'M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM5 11a7 7 0 0 0 14 0M12 18v3',
  micoff: 'M3 3l18 18M9 9v3a3 3 0 0 0 5.1 2.1M15 9.3V6a3 3 0 0 0-5.9-.8M5 11a7 7 0 0 0 11.2 5.6M19 11a7 7 0 0 1-.6 2.8M12 18v3',
  hangup: 'M3 15.5c5-4.7 13-4.7 18 0l-2 2.5-3.5-1.5v-2.4a11 11 0 0 0-7 0v2.4L5 18z',
  keypad: 'M6 5h.01M12 5h.01M18 5h.01M6 11h.01M12 11h.01M18 11h.01M6 17h.01M12 17h.01M18 17h.01M12 21h.01',
  send: 'M22 2 11 13M22 2l-7 20-4-9-9-4z',
  clip: 'M21.4 11.1l-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5',
  note: 'M4 4h16v12l-4 4H4zM16 20v-4h4M8 9h8M8 13h5',
  incoming: 'M16 3v5h5M21 3l-6 6M22 16.9v3a2 2 0 0 1-2.2 2A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z',
  outgoing: 'M21 8V3h-5M15 9l6-6M22 16.9v3a2 2 0 0 1-2.2 2A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z',
  missed: 'M23 1l-6 6M17 1l6 6M22 16.9v3a2 2 0 0 1-2.2 2A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z',
  shield: 'M12 2l8 3v6c0 5-3.4 9.3-8 11-4.6-1.7-8-6-8-11V5z',
});

let STATUS = null;
async function loadStatus(force) { if (!STATUS || force) STATUS = await api('comms/status').catch(() => null); return STATUS; }
const access = () => STATUS?.access || 'none';
const canUse = () => ['agent', 'manager', 'admin'].includes(access());
const canManage = () => ['manager', 'admin'].includes(access());
const isOwner = () => access() === 'admin';
const fmtPhone = e => /^\+1\d{10}$/.test(e || '') ? '(' + e.slice(2, 5) + ') ' + e.slice(5, 8) + '-' + e.slice(8) : (e || '');
const dur = s => { s = Number(s) || 0; return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const fileToBase64 = f => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(f); });

/* ---------------- Browser phone ---------------- */
// Calls in the browser use Twilio's Voice SDK. They work while Jobfather is open; phones can't reliably ring a
// web app in the background, so employees can also have calls forwarded to their own cell (Settings → Phone).
const Phone = {
  device: null, call: null, ready: false, error: null, startedAt: 0, timer: null,
  wantsIncoming: () => localStorage.getItem('jf-ring-here') !== 'off',
  async loadSdk() {
    if (window.Twilio?.Device) return;
    await new Promise((resolve, reject) => { const s = document.createElement('script'); s.src = '/twilio-voice.min.js'; s.onload = resolve; s.onerror = () => reject(new Error('Could not load the calling component')); document.head.append(s); });
  },
  async init() {
    if (this.device || !STATUS?.browserCalling || !canUse()) return this.device;
    try {
      await this.loadSdk();
      const t = await api('comms/token');
      const d = new window.Twilio.Device(t.token, {codecPreferences: ['opus', 'pcmu'], closeProtection: 'A call is in progress. Leave anyway?', logLevel: 'error'});
      d.on('registered', () => { this.ready = true; paintPhoneState(); });
      d.on('unregistered', () => { this.ready = false; paintPhoneState(); });
      d.on('error', e => { this.error = e?.message || 'Calling error'; paintPhoneState(); });
      d.on('incoming', call => showIncoming(call));
      d.on('tokenWillExpire', async () => { try { d.updateToken((await api('comms/token')).token); } catch {} });
      this.device = d;
      if (this.wantsIncoming()) await d.register();
    } catch (e) { this.error = e.message; }
    paintPhoneState();
    return this.device;
  },
  async setIncoming(on) {
    localStorage.setItem('jf-ring-here', on ? 'on' : 'off');
    await this.init();
    if (!this.device) return;
    if (on && this.device.state !== 'registered') await this.device.register();
    if (!on && this.device.state === 'registered') await this.device.unregister();
  },
  async dial(number, label) {
    if (this.call) { toast('Finish the current call first', true); return; }
    await this.init();
    if (!this.device) return offerFallback(number, this.error || 'Browser calling is not set up yet');
    try {
      const call = await this.device.connect({params: {To: number}});
      this.attach(call, label || fmtPhone(number), 'Calling…');
    } catch (e) { offerFallback(number, e.message || 'Could not start the call (microphone blocked?)'); }
  },
  attach(call, label, stateText) {
    this.call = call; this.startedAt = 0;
    showCallBar(label, stateText);
    call.on('accept', () => { this.startedAt = Date.now(); tick(); });
    const end = () => { this.call = null; clearInterval(this.timer); hideCallBar(); setTimeout(refreshAfterCall, 1500); };
    call.on('disconnect', end); call.on('cancel', end); call.on('reject', end);
    call.on('error', e => { toast(e?.message || 'Call error', true); end(); });
  },
};
function offerFallback(number, reason) {
  openDrawer('Call ' + fmtPhone(number), body => {
    body.append(h('p', {class: 'muted', text: reason + '. You can still call from the business number:'}),
      h('div', {class: 'actions'}, btn('Call my cell first', () => bridge(number), 'primary', 'phone'), h('a', {class: 'btn', href: 'tel:' + number}, icon('phone'), h('span', {text: 'Use this phone (shows your own number)'}))));
    return async () => {};
  }, 'Close');
}
async function bridge(number) {
  try { await api('comms/calls/bridge', 'POST', {to: number}); closeDrawer(); toast('Your cell will ring now — answer to be connected'); }
  catch (e) { toast(e.message, true); }
}
function callBarEl() { return document.getElementById('jf-callbar'); }
function showCallBar(label, stateText) {
  hideCallBar();
  const mute = btn('Mute', () => { const m = !Phone.call?.isMuted(); Phone.call?.mute(m); mute.classList.toggle('on', m); mute.querySelector('span').textContent = m ? 'Unmute' : 'Mute'; }, 'callbar-btn', 'mic');
  const keypad = h('div', {class: 'callbar-keypad', hidden: true}, ...'123456789*0#'.split('').map(d => h('button', {type: 'button', text: d, onclick: () => Phone.call?.sendDigits(d)})));
  const bar = h('div', {class: 'callbar', id: 'jf-callbar', role: 'region', 'aria-label': 'Active call'},
    h('div', {class: 'callbar-who'}, h('strong', {text: label}), h('span', {id: 'jf-callstate', text: stateText})),
    h('div', {class: 'callbar-actions'}, mute, btn('Keypad', () => { keypad.hidden = !keypad.hidden; }, 'callbar-btn', 'keypad'), btn('Hang up', () => Phone.call?.disconnect(), 'callbar-btn hangup', 'hangup')), keypad);
  document.body.append(bar);
}
function tick() { clearInterval(Phone.timer); Phone.timer = setInterval(() => { const el = document.getElementById('jf-callstate'); if (el) el.textContent = dur(Math.round((Date.now() - Phone.startedAt) / 1000)); }, 1000); }
function hideCallBar() { callBarEl()?.remove(); }
async function showIncoming(call) {
  const from = call.parameters?.From || '';
  let who = fmtPhone(from) || 'Unknown caller';
  const panel = h('div', {class: 'incoming', role: 'alertdialog', 'aria-label': 'Incoming call'}, h('div', {class: 'incoming-pulse'}, icon('phone')), h('div', {class: 'incoming-who'}, h('span', {text: 'Incoming call'}), h('strong', {id: 'jf-incoming-name', text: who}), h('small', {text: fmtPhone(from)})),
    h('div', {class: 'actions'}, btn('Decline', () => { call.reject(); panel.remove(); }, 'danger'), btn('Answer', () => { call.accept(); panel.remove(); Phone.attach(call, who, 'Connected'); Phone.startedAt = Date.now(); tick(); }, 'primary', 'phone')));
  document.body.append(panel);
  const gone = () => panel.remove();
  call.on('cancel', gone); call.on('disconnect', gone); call.on('reject', gone);
  try { const r = await api('comms/lookup?' + qs({phone: from})); if (r.customer) { who = r.customer.name; const el = document.getElementById('jf-incoming-name'); if (el) el.textContent = who; } } catch {}
}
function paintPhoneState() { const el = document.getElementById('jf-phone-state'); if (el) el.replaceChildren(...phoneStateNodes()); }
function phoneStateNodes() {
  if (!STATUS?.browserCalling) return [h('span', {class: 'badge b-gray', text: 'Browser calling off'})];
  if (Phone.error) return [h('span', {class: 'badge b-red', text: Phone.error})];
  const ring = h('input', {type: 'checkbox', checked: Phone.wantsIncoming(), onchange: e => Phone.setIncoming(e.target.checked).then(paintPhoneState)});
  return [h('span', {class: 'badge ' + (Phone.ready ? 'b-green' : 'b-gray'), text: Phone.ready ? 'Ready for calls' : 'Phone idle'}), h('label', {class: 'ring-toggle'}, ring, h('span', {text: 'Ring this device'}))];
}
function refreshAfterCall() { updateBadge(); if (location.hash.startsWith('#/comms')) route(); }

/* ---------------- Unread badge ---------------- */
async function updateBadge() {
  if (!canUse()) return;
  try {
    const u = await api('comms/unread');
    const n = u.messages + u.calls + u.voicemail;
    const a = document.querySelector('#nav a[data-path="comms"]');
    if (!a) return;
    a.querySelector('.nav-badge')?.remove();
    if (n) a.append(h('span', {class: 'nav-badge', text: n > 99 ? '99+' : String(n), 'aria-label': n + ' unread'}));
  } catch {}
}

/* ---------------- Communications page ---------------- */
PAGES.comms = async (root, id, params) => {
  await loadStatus(true);
  if (!canUse()) { root.append(pageHead('Communications'), card('No phone access', emptyState('Your account doesn’t have phone access', 'Ask an owner to give you access in Settings → Phone → Employee access.'))); return; }
  const view = params.get('view') || (id ? 'messages' : 'messages');
  const head = pageHead('Communications', STATUS.connected ? 'Business line ' + (STATUS.numberDisplay || '— no number chosen') : 'Phone line not connected',
    h('div', {id: 'jf-phone-state', class: 'phone-state'}, ...phoneStateNodes()),
    btn('New text', () => newConversation(), '', 'message'), btn('Dial', () => go('comms?view=dialer'), 'primary', 'keypad'));
  root.append(head);
  if (!STATUS.connected || !STATUS.number) {
    root.append(card('Set up the business phone line', h('div', {class: 'card-body'}, h('p', {text: 'Connect Twilio and choose a phone number to make and receive calls and texts here.'}),
      isOwner() ? h('a', {class: 'btn primary', href: '#/settings/phone', text: 'Open phone setup'}) : h('p', {class: 'muted', text: 'Ask an owner to finish phone setup in Settings → Phone.'}))));
  }
  if (!STATUS.texting.ready && STATUS.connected) root.append(h('div', {class: 'note warn comms-warn', text: 'Texting is paused: ' + STATUS.texting.reason + '. Calls still work.' + (isOwner() ? ' See Settings → Phone → Setup.' : '')}));
  const tabs = h('div', {class: 'tabs card comms-tabs'});
  for (const [v, label, ic] of [['messages', 'Messages', 'message'], ['calls', 'Calls', 'phone'], ['voicemail', 'Voicemail', 'voicemail'], ['dialer', 'Dial pad', 'keypad'], ['templates', 'Templates', 'note']])
    tabs.append(h('a', {href: '#/comms?view=' + v, class: v === view && !(id && v !== 'messages') ? 'active' : ''}, icon(ic), h('span', {text: label})));
  root.append(tabs);
  if (view === 'calls' || view === 'voicemail') return callsView(root, view, params);
  if (view === 'dialer') return dialerView(root, params);
  if (view === 'templates') return templatesView(root);
  return inboxView(root, id, params);
};

async function inboxView(root, id, params) {
  const filter = params.get('filter') || 'open', q = params.get('q') || '';
  const layout = h('div', {class: 'comms' + (id ? ' has-thread' : '')});
  const listCol = h('div', {class: 'card comms-list'});
  const chips = h('div', {class: 'chips'});
  for (const [f, label] of [['open', 'Open'], ['unread', 'Unread'], ['mine', 'Assigned to me'], ['leads', 'Unknown callers'], ['closed', 'Closed'], ['all', 'All']])
    chips.append(h('a', {href: '#/comms?' + qs({filter: f, q}), class: 'chip' + (f === filter ? ' active' : ''), text: label}));
  const search = h('input', {type: 'search', placeholder: 'Search names, numbers, messages', value: q, 'aria-label': 'Search conversations'});
  let t; search.oninput = () => { clearTimeout(t); t = setTimeout(() => { location.hash = '#/comms?' + qs({filter, q: search.value.trim()}); }, 350); };
  listCol.append(h('div', {class: 'comms-list-head'}, search, chips));
  const rows = await api('comms/conversations?' + qs({filter, q}));
  const ul = h('div', {class: 'conv-list', role: 'list'});
  for (const c of rows) {
    const name = c.customer_name || c.display_name || c.phoneDisplay;
    ul.append(h('a', {href: '#/comms/' + c.id + (location.hash.includes('?') ? '?' + location.hash.split('?')[1] : ''), role: 'listitem', class: 'conv' + (c.id === id ? ' active' : '') + (c.unread ? ' unread' : '')},
      initials(c.customer_name ? name : '?'), h('div', {class: 'conv-main'}, h('div', {class: 'conv-top'}, h('strong', {text: name}), h('time', {text: c.last_activity_at ? fmtDateTime(c.last_activity_at) : ''})),
        h('div', {class: 'conv-sub'}, h('span', {text: c.last_preview || ''}), c.customer_id ? null : h('span', {class: 'tag', text: 'Lead'}), c.unread ? h('span', {class: 'count-pill', text: String(c.unread)}) : null))));
  }
  if (!rows.length) ul.append(emptyState(q ? 'No matches' : 'No conversations yet', q ? 'Try a different name, number or word.' : 'Texts, calls and voicemails from customers appear here.'));
  listCol.append(ul);
  const threadCol = h('div', {class: 'comms-thread'});
  layout.append(listCol, threadCol);
  root.append(layout);
  if (id) await renderConversation(threadCol, id);
  else threadCol.append(card('Select a conversation', emptyState('Pick a conversation', 'Or start a new text or call from the buttons above.')));
}

async function renderConversation(col, id) {
  const d = await api('comms/conversations/' + id);
  const c = d.conversation, name = c.customer_name || c.display_name || c.phoneDisplay;
  if (c.unread) api('comms/conversations/' + id + '/read', 'POST', {}).then(updateBadge).catch(() => {});
  const back = h('a', {class: 'btn ghost sm only-narrow', href: '#/comms'}, icon('back'), h('span', {text: 'All'}));
  const header = h('div', {class: 'card thread-head'}, back,
    h('div', {class: 'person'}, initials(c.customer_name ? name : '?'), two(name, c.phoneDisplay + (c.customer_id ? '' : ' · Unknown caller'))),
    h('div', {class: 'actions'}, btn('Call', () => Phone.dial(c.phone, name), 'primary', 'phone'), btn('Cell first', () => bridge(c.phone), 'sm', 'outgoing'),
      btn(c.status === 'closed' ? 'Reopen' : 'Close', () => act(async () => { await api('comms/conversations/' + id + '/close', 'POST', {open: c.status === 'closed'}); route(); }), 'sm ghost')));
  const timeline = h('div', {class: 'timeline', role: 'log', 'aria-live': 'polite'});
  let lastDay = '';
  for (const t of d.timeline) {
    const day = fmtDate(t.at);
    if (day !== lastDay) { timeline.append(h('div', {class: 'tl-day', text: day})); lastDay = day; }
    timeline.append(timelineItem(t));
  }
  if (!d.timeline.length) timeline.append(h('p', {class: 'muted center', text: 'No messages yet.'}));
  const composer = composerFor(c, d);
  const thread = h('div', {class: 'card thread'}, timeline, composer);
  const side = customerPanel(d);
  col.append(header, h('div', {class: 'thread-grid'}, thread, side));
  setTimeout(() => { timeline.scrollTop = timeline.scrollHeight; }, 0);
}
function timelineItem(t) {
  const time = new Date(/Z$/.test(t.at) ? t.at : String(t.at).replace(' ', 'T') + 'Z').toLocaleTimeString(undefined, {hour: 'numeric', minute: '2-digit'});
  if (t.type === 'note') return h('div', {class: 'tl-note'}, h('div', {class: 'tl-meta'}, icon('note'), h('span', {text: 'Internal note · ' + (t.by || '') + ' · ' + time})), h('p', {text: t.body}));
  if (t.type === 'call') {
    const label = t.direction === 'in' ? ({answered: 'Incoming call', missed: 'Missed call', voicemail: 'Voicemail'}[t.outcome] || 'Incoming call') : 'Outgoing call' + (t.outcome && t.outcome !== 'answered' ? ' · ' + t.outcome : '');
    const ic = t.outcome === 'missed' ? 'missed' : t.outcome === 'voicemail' ? 'voicemail' : t.direction === 'in' ? 'incoming' : 'outgoing';
    const row = h('div', {class: 'tl-call' + (t.outcome === 'missed' ? ' missed' : '')}, icon(ic), h('div', null, h('strong', {text: label}), h('span', {class: 'tl-meta', text: [time, t.duration ? dur(t.duration) : '', t.by ? 'by ' + t.by : '', t.leg === 'bridge' ? 'via cell' : ''].filter(Boolean).join(' · ')}),
      t.recording ? h('audio', {controls: true, preload: 'none', src: '/api/comms/recording/' + t.id, class: 'tl-audio'}) : null,
      t.transcription ? h('p', {class: 'tl-transcript', text: '“' + t.transcription + '”'}) : null));
    return row;
  }
  const media = [];
  for (let i = 0; i < (t.numMedia || 0); i++) media.push(h('a', {href: '/api/comms/mms/' + t.id + '/' + i, target: '_blank', rel: 'noopener'}, h('img', {src: '/api/comms/mms/' + t.id + '/' + i, alt: 'Attachment ' + (i + 1), loading: 'lazy'})));
  return h('div', {class: 'bubble-row ' + (t.direction === 'in' ? 'in' : 'out')}, h('div', {class: 'bubble'}, media.length ? h('div', {class: 'bubble-media'}, ...media) : null, t.body ? h('p', {text: t.body}) : null),
    h('div', {class: 'tl-meta', text: [time, t.direction === 'out' ? (t.automation ? 'Automated' : t.by || '') : '', t.direction === 'out' ? (t.error ? 'Failed: ' + t.error : t.status || '') : ''].filter(Boolean).join(' · ')}));
}
function composerFor(c, d) {
  const ready = STATUS.texting.ready;
  let mode = 'text', mediaIds = [];
  const ta = h('textarea', {rows: 2, maxLength: 1600, placeholder: ready ? 'Write a text…' : 'Texting is paused: ' + STATUS.texting.reason, 'aria-label': 'Message'});
  const counter = h('span', {class: 'cell-sub'});
  const attachments = h('div', {class: 'attach-list'});
  ta.oninput = () => { const n = ta.value.length; counter.textContent = mode === 'text' && n ? n + ' chars · ' + Math.max(1, Math.ceil(n / (/[^\x00-\x7f]/.test(ta.value) ? 67 : 153))) + ' segment(s)' : ''; };
  const send = btn('Send', () => act(async () => {
    const body = ta.value.trim(); if (!body && !mediaIds.length) return;
    send.disabled = true;
    try {
      if (mode === 'note') await api('comms/conversations/' + c.id + '/notes', 'POST', {body});
      else await api('comms/messages', 'POST', {conversationId: c.id, body: body || ' ', mediaIds});
      toast(mode === 'note' ? 'Note added' : 'Sent'); route();
    } finally { send.disabled = false; }
  }), 'primary', 'send');
  const modeText = h('button', {type: 'button', class: 'seg on', text: 'Text'}), modeNote = h('button', {type: 'button', class: 'seg', text: 'Internal note'});
  const setMode = m => { mode = m; modeText.classList.toggle('on', m === 'text'); modeNote.classList.toggle('on', m === 'note'); ta.placeholder = m === 'note' ? 'Only your team sees notes' : (ready ? 'Write a text…' : 'Texting is paused'); ta.disabled = m === 'text' && !ready; send.disabled = m === 'text' && !ready; composer.classList.toggle('note-mode', m === 'note'); };
  modeText.onclick = () => setMode('text'); modeNote.onclick = () => setMode('note');
  const tpl = btn('Templates', async () => {
    const list = (await api('comms/templates')).filter(t => (t.channel || 'sms') !== 'email');
    const first = (d.conversation.customer_name || '').split(/\s+/)[0] || '';
    openDrawer('Insert a template', body => {
      if (!list.length) body.append(emptyState('No templates yet', canManage() ? 'Add some under Communications → Templates.' : 'Ask a manager to add templates.'));
      for (const t of list) body.append(h('button', {type: 'button', class: 'template-pick', onclick: () => { ta.value = t.body.replace(/\{\{\s*first_name\s*\}\}/g, first).replace(/\{\{\s*company\s*\}\}/g, 'Garbage Gladiators'); ta.dispatchEvent(new Event('input')); closeDrawer(); ta.focus(); }}, h('strong', {text: t.name}), h('span', {text: t.body})));
      return async () => {};
    }, 'Close');
  }, 'sm ghost', 'note');
  const file = h('input', {type: 'file', accept: 'image/jpeg,image/png,image/gif', hidden: true});
  file.onchange = () => act(async () => {
    const f = file.files[0]; if (!f) return;
    if (f.size > 900000) throw new Error('Images must be under 900 KB');
    const r = await api('comms/mms', 'POST', {contentType: f.type, data: await fileToBase64(f)});
    mediaIds.push(r.id); attachments.append(h('span', {class: 'tag', text: '📷 ' + f.name.slice(0, 30)})); file.value = '';
  });
  const attach = btn('Photo', () => file.click(), 'sm ghost', 'clip');
  ta.onkeydown = e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send.click(); };
  const composer = h('div', {class: 'composer'}, h('div', {class: 'seg-wrap'}, modeText, modeNote), ta, attachments, h('div', {class: 'composer-bar'}, tpl, attach, file, counter, send));
  setMode('text');
  return composer;
}
function customerPanel(d) {
  const c = d.conversation, s = d.summary;
  const items = [];
  const who = h('div', {class: 'card-body stack-sm'}, h('div', {class: 'cell-sub', text: c.assigned_name ? 'Assigned to ' + c.assigned_name : 'Not assigned — anyone can pick it up'}));
  api('team/members').then(ms => {
    const sel = J.select(ms.map(m => [m.id, m.name]), c.assigned_to || '', 'Nobody');
    sel.onchange = () => act(async () => { await api('comms/conversations/' + c.id + '/assign', 'POST', {userId: sel.value || null}); toast(sel.value ? 'Assigned' : 'Unassigned'); });
    who.append(sel);
  }).catch(() => {});
  items.push(card('Owner of this conversation', who));
  if (d.possibleDuplicates.length) items.push(h('div', {class: 'note warn', text: 'More than one client has this number: ' + d.possibleDuplicates.map(x => x.name).join(', ') + '. Merge or correct duplicates to keep history in one place.'}));
  if (!c.customer_id) {
    items.push(card('Unknown caller', h('div', {class: 'card-body stack-sm'}, h('p', {class: 'muted', text: 'Not linked to a client yet. Nothing is created automatically, so you won’t get duplicate clients.'}),
      btn('Create client', () => recordForm('customers', null, {phone: c.phoneDisplay}, async cid => { await api('comms/conversations/' + c.id + '/link', 'POST', {customerId: cid}); toast('Client created and linked'); route(); }), 'primary', 'plus'),
      btn('Link to existing client', () => linkClient(c), '', 'users'))));
  } else {
    const link = (type, x, label) => h('li', null, h('a', {href: '#/' + type + '/' + enc(x.id)}, h('span', {text: label})), badge(type, x.status));
    items.push(card('Client', h('div', {class: 'card-body stack-sm'}, h('a', {class: 'cell-main', href: '#/clients/' + c.customer_id, text: c.customer_name}),
      ...(s.addresses.length ? s.addresses.map(a => h('div', {class: 'cell-sub', text: '📍 ' + a})) : []),
      h('div', {class: 'actions'},
        btn('Request', () => recordForm('requests', null, {customer_id: c.customer_id, description: lastInbound(d)}, x => go('requests/' + enc(x))), 'sm', 'plus'),
        btn('Quote', () => recordForm('quotes', null, {customer_id: c.customer_id, total_cents: 0}, x => go('quotes/' + enc(x))), 'sm', 'plus'),
        btn('Job', () => recordForm('jobs', null, {customer_id: c.customer_id}, x => go('jobs/' + enc(x))), 'sm', 'plus'))),
      h('ul', {class: 'list-plain mini'}, ...s.requests.map(x => link('requests', x, 'Request · ' + fmtDate(x.created_at))), ...s.quotes.map(x => link('quotes', x, 'Quote #' + window.JF.docNo(x) + ' · ' + money(x.total_cents))),
        ...s.jobs.map(x => link('jobs', x, x.title)), ...s.invoices.map(x => link('invoices', x, 'Invoice #' + window.JF.docNo(x) + ' · ' + money(x.total_cents - x.paid_cents) + ' due')))));
  }
  const cs = d.consent;
  const consentText = cs.transactional === 'opted_out' ? 'Opted out (replied STOP) — no texts' : cs.transactional === 'opted_in' ? 'Texting consent on file' : 'Texting: implied by giving their number';
  const excluded = d.exceptions.includes('*');
  items.push(card('Texting consent', h('div', {class: 'card-body stack-sm'}, h('div', {class: 'cell-sub', text: consentText}), h('div', {class: 'cell-sub', text: 'Marketing texts (reviews, follow-ups): ' + ({opted_in: 'allowed', opted_out: 'opted out', none: 'no consent'}[cs.marketing])}),
    cs.source ? h('div', {class: 'cell-sub', text: 'Source: ' + cs.source}) : null,
    btn('Record consent', () => consentForm(c.phone, cs), 'sm', 'shield'),
    c.customer_id ? h('label', {class: 'field check'}, h('input', {type: 'checkbox', checked: excluded, onchange: e => act(async () => { await api('comms/exceptions', 'POST', {customerId: c.customer_id, automationKey: '*', excluded: e.target.checked}); toast(e.target.checked ? 'Automated texts turned off for this client' : 'Automated texts turned on'); })}), h('span', {text: 'No automated texts for this client'})) : null)));
  return h('div', {class: 'thread-side stack'}, ...items);
}
const lastInbound = d => d.timeline.filter(t => t.type === 'message' && t.direction === 'in').slice(-3).map(t => t.body).filter(Boolean).join('\n') || (d.timeline.find(t => t.transcription)?.transcription || '');
function linkClient(c) {
  openDrawer('Link to a client', body => {
    const picker = clientPicker({allowNew: false});
    const save = h('input', {type: 'checkbox', checked: true});
    body.append(field('Client', picker.input), h('label', {class: 'field check'}, save, h('span', {text: 'Save ' + c.phoneDisplay + ' as their phone if they don’t have one'})));
    return async () => { if (!picker.hidden.value) throw new Error('Choose a client'); await api('comms/conversations/' + c.id + '/link', 'POST', {customerId: picker.hidden.value, savePhone: save.checked}); toast('Linked'); route(); };
  }, 'Link');
}
function consentForm(phone, cs) {
  openDrawer('Record texting consent', body => {
    const t = select([['implied', 'Implied (gave us their number)'], ['opted_in', 'Agreed to texts'], ['opted_out', 'Does not want texts']], cs.transactional, 'Service texts');
    const m = select([['none', 'No marketing consent'], ['opted_in', 'Agreed to marketing texts'], ['opted_out', 'Declined marketing texts']], cs.marketing, 'Marketing texts');
    const src = h('input', {required: true, maxLength: 120, placeholder: 'e.g. Said yes on the phone, 3/4'});
    body.append(h('p', {class: 'muted', text: 'Changes are logged with your name. A customer who replies STOP can only opt back in by texting START.'}), field('Service texts (appointments, invoices)', t), field('Marketing texts (reviews, follow-ups)', m), field('How was consent given?', src));
    return async () => { await api('comms/consent', 'POST', {phone, transactional: t.value, marketing: m.value, source: src.value}); toast('Consent recorded'); route(); };
  }, 'Save');
}
function newConversation() {
  openDrawer('New text', body => {
    const picker = clientPicker({allowNew: false});
    const num = h('input', {type: 'tel', placeholder: 'Or type a mobile number'});
    body.append(field('Client', picker.input, 'Search by name, phone or email'), field('Mobile number', num));
    return async () => {
      let phone = num.value.trim();
      if (!phone && picker.hidden.value) { const cust = await api('customers/' + enc(picker.hidden.value)); phone = cust.phone; if (!phone) throw new Error('That client has no phone number on file'); }
      if (!phone) throw new Error('Choose a client or enter a number');
      const r = await api('comms/conversations', 'POST', {phone});
      go('comms/' + r.id);
    };
  }, 'Open conversation');
}

async function callsView(root, view, params) {
  const filter = view === 'voicemail' ? 'voicemail' : params.get('filter') || 'all';
  const wrap = h('div', {class: 'card'});
  if (view === 'calls') {
    const chips = h('div', {class: 'chips pad'});
    for (const [f, label] of [['all', 'All'], ['missed', 'Missed'], ['in', 'Incoming'], ['out', 'Outgoing']]) chips.append(h('a', {href: '#/comms?' + qs({view: 'calls', filter: f}), class: 'chip' + (f === filter ? ' active' : ''), text: label}));
    wrap.append(chips);
  }
  const rows = await api('comms/calls?' + qs({filter}));
  if (!rows.length) wrap.append(emptyState(view === 'voicemail' ? 'No voicemails' : 'No calls yet', view === 'voicemail' ? 'Voicemails from callers appear here with playback' + (STATUS.texting ? '' : '') + '.' : 'Incoming and outgoing calls on the business line appear here.'));
  const list = h('ul', {class: 'list-plain calls'});
  for (const r of rows) {
    const name = r.customer_name || r.phoneDisplay || r.from_number;
    const label = r.direction === 'in' ? ({answered: 'Answered', missed: 'Missed', voicemail: 'Voicemail'}[r.outcome] || r.status || 'Incoming') : 'Outgoing' + (r.leg === 'bridge' ? ' (via cell)' : '');
    const ic = r.outcome === 'missed' ? 'missed' : r.outcome === 'voicemail' ? 'voicemail' : r.direction === 'in' ? 'incoming' : 'outgoing';
    list.append(h('li', {class: (r.seen ? '' : 'unseen ') + (r.outcome === 'missed' ? 'missed' : '')},
      h('div', {class: 'call-row'}, h('span', {class: 'call-ic'}, icon(ic)), h('a', {href: r.conversation_id ? '#/comms/' + r.conversation_id : '#/comms'}, two(name, label + ' · ' + fmtDateTime(r.started_at) + (r.duration ? ' · ' + dur(r.duration) : '') + (r.username ? ' · ' + r.username : ''))),
        h('div', {class: 'actions'}, btn('Call back', () => Phone.dial(r.direction === 'in' ? r.from_number : r.to_number, name), 'sm', 'phone'), !r.seen ? btn('Mark heard', () => act(async () => { await api('comms/calls/' + r.id + '/seen', 'POST', {}); updateBadge(); route(); }), 'sm ghost') : null)),
      r.recording_sid && (r.recording_kind === 'voicemail' || canManage()) ? h('audio', {controls: true, preload: 'none', src: '/api/comms/recording/' + r.id, class: 'tl-audio'}) : null,
      r.transcription ? h('p', {class: 'tl-transcript', text: '“' + r.transcription + '”'}) : null));
  }
  wrap.append(list);
  root.append(wrap);
}
function dialerView(root, params) {
  const input = h('input', {type: 'tel', class: 'dial-input', value: params.get('to') || '', placeholder: 'Enter a number', 'aria-label': 'Phone number', autocomplete: 'off'});
  const key = d => h('button', {type: 'button', class: 'dial-key', onclick: () => { input.value += d; if (Phone.call) Phone.call.sendDigits(d); input.focus(); }}, h('strong', {text: d}), h('small', {text: {2: 'ABC', 3: 'DEF', 4: 'GHI', 5: 'JKL', 6: 'MNO', 7: 'PQRS', 8: 'TUV', 9: 'WXYZ', 0: '+'}[d] || ''}));
  const pad = h('div', {class: 'dial-pad'}, ...'123456789*0#'.split('').map(key));
  const number = () => input.value.trim();
  root.append(h('div', {class: 'card dialer'}, input, pad,
    h('div', {class: 'dial-actions'}, btn('Call', () => number() && Phone.dial(number()), 'primary dial-call', 'phone'), btn('Call my cell first', () => number() && bridge(number()), '', 'outgoing'),
      btn('Text', () => act(async () => { if (!number()) return; const r = await api('comms/conversations', 'POST', {phone: number()}); go('comms/' + r.id); }), '', 'message'),
      btn('⌫', () => { input.value = input.value.slice(0, -1); }, 'ghost')),
    h('p', {class: 'cell-sub center', text: 'Calls show the business number. International and premium numbers are blocked unless an owner allows them.'})));
}
async function templatesView(root) {
  const list = await api('comms/templates');
  const c = card('Message templates', h('ul', {class: 'list-plain'}, ...list.map(t => h('li', null, two(t.name + ' · ' + ({sms: 'Text', email: 'Email', both: 'Text & email'}[t.channel || 'sms']), (t.subject ? t.subject + ' — ' : '') + t.body), canManage() ? h('div', {class: 'actions'}, btn('Edit', () => templateForm(t), 'sm ghost'), btn('Delete', () => { if (confirm('Delete this template?')) act(async () => { await api('comms/templates/' + t.id + '/delete', 'POST', {}); route(); }); }, 'sm ghost danger')) : null))),
    canManage() ? btn('New template', () => templateForm(null), 'sm primary', 'plus') : null);
  if (!list.length) c.append(emptyState('No templates yet', 'Save replies you send often, like directions, pricing basics or “running late”. Use {{first_name}} to fill in the client’s name.'));
  root.append(c);
}
function templateForm(t) {
  openDrawer(t ? 'Edit template' : 'New template', body => {
    const name = h('input', {required: true, maxLength: 80, value: t?.name || ''}), text = h('textarea', {required: true, maxLength: 10000, value: t?.body || '', rows: 6});
    const ch = J.select([['sms', 'Text message'], ['email', 'Email'], ['both', 'Text and email']], t?.channel || 'sms', 'Used for'), subj = h('input', {maxLength: 200, value: t?.subject || ''});
    const subjWrap = field('Email subject', subj); const sync = () => { subjWrap.hidden = ch.value === 'sms'; }; ch.onchange = sync; sync();
    body.append(field('Name', name), field('Used for', ch), subjWrap, field('Message', text, 'You can use {{first_name}}, {{customer_name}}, {{company}}, {{company_phone}} and {{review_link}}. Texts are limited to 1,000 characters.'));
    return async () => { await api('comms/templates', 'POST', {id: t?.id, name: name.value, body: text.value, channel: ch.value, subject: subj.value}); toast('Template saved'); route(); };
  }, 'Save');
}

/* ---------------- Shortcuts on client and job pages ---------------- */
function contactButtons(c) {
  if (!canUse() || !STATUS?.connected || !c.phone) return null;
  const callMenu = J.dropdown ? J.dropdown('Call', [['Call from this browser', () => Phone.dial(c.phone, c.name)], ['Call my cell first', () => bridge(c.phone)], ['Use this phone’s dialer', () => { location.href = 'tel:' + c.phone.replace(/[^+0-9]/g, ''); }]]) : null;
  if (callMenu) callMenu.querySelector('.btn').replaceChildren(icon('phone'), h('span', {text: 'Call'}));
  const text = btn('Text', () => act(async () => { const r = await api('comms/conversations', 'POST', {phone: c.phone}); go('comms/' + r.id); }), '', 'message');
  return h('span', {class: 'actions'}, callMenu, text);
}
async function clientTimeline(main, c) {
  if (!canUse()) return;
  let r; try { r = await api('comms/customer/' + c.id); } catch { return; }
  const items = r.conversations.flatMap(x => x.timeline.map(t => ({...t, conv: x.conversation.id}))).sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 25);
  const body = items.length ? h('ul', {class: 'list-plain'}, ...items.map(t => h('li', null, h('a', {href: '#/comms/' + t.conv}, two(
    t.type === 'note' ? '📝 Note: ' + t.body.slice(0, 80) : t.type === 'call' ? (t.outcome === 'missed' ? '📵 Missed call' : t.outcome === 'voicemail' ? '🎙️ Voicemail' : (t.direction === 'in' ? '📞 Incoming call' : '📞 Outgoing call')) + (t.duration ? ' · ' + dur(t.duration) : '') : (t.direction === 'in' ? '💬 ' : '➡️ ') + (t.body || 'Photo').slice(0, 90),
    fmtDateTime(t.at) + (t.by ? ' · ' + t.by : '') + (t.automation ? ' · automated' : '')))))) : emptyState('No calls or texts yet', 'Calls, texts, voicemails and notes with this client appear here.');
  main.append(card('Communications', body, r.conversations[0] ? h('a', {class: 'btn sm', href: '#/comms/' + r.conversations[0].conversation.id, text: 'Open conversation'}) : null));
}
function onMyWayButton(j) {
  if (!canUse() || !STATUS?.texting?.ready || !['scheduled', 'in_progress'].includes(j.status)) return null;
  return btn('On my way', () => openDrawer('Text “on my way”', body => {
    const eta = select([['10', '10 minutes'], ['15', '15 minutes'], ['20', '20 minutes'], ['30', '30 minutes'], ['45', '45 minutes'], ['60', '1 hour']], '30', 'Arriving in');
    body.append(h('p', {class: 'muted', text: 'Sends the On-my-way text to ' + (j.customer_name || 'the client') + ' from the business number. Once per job per day.'}), field('Arriving in about', eta));
    return async () => { await api('comms/on-my-way', 'POST', {jobId: j.id, eta: Number(eta.value)}); toast('On-my-way text sent'); };
  }, 'Send text'), '', 'truck');
}
async function integrationCard() {
  await loadStatus(true);
  const connected = !!STATUS?.connected;
  return intCard('☎', '#c9a227', 'Business phone & texting (Twilio)', 'Calls, texts, voicemail and automated customer messages, built into Jobfather. Replaces Grasshopper.',
    statusBadge(connected && !!STATUS.number, 'Connected · ' + (STATUS?.numberDisplay || ''), connected ? 'Choose a number' : 'Not connected'),
    h('div', {class: 'note', text: connected ? 'Texting: ' + (STATUS.texting.ready ? 'active' : STATUS.texting.reason) + '.' : 'Connect a Twilio account to run your business line from Jobfather. Setup walks you through each step, including moving your Grasshopper number.'}),
    h('div', null, h('a', {class: 'btn primary sm', href: '#/settings/phone', text: connected ? 'Phone settings' : 'Set up the phone line'})));
}

/* ---------------- Settings → Phone ---------------- */
const SECTIONS = [['setup', 'Setup', 'admin'], ['calls', 'Calls & voicemail', 'admin'], ['texting', 'Texting rules', 'admin'], ['team', 'Employee access', 'admin'], ['automations', 'Automations', 'manager'], ['usage', 'Usage & costs', 'manager'], ['retention', 'Data retention', 'admin'], ['ai', 'AI receptionist', 'admin'], ['migration', 'Grasshopper move', 'admin'], ['logs', 'Event log', 'admin']];
SETTINGS.phone = async (root, params) => {
  await loadStatus(true);
  if (!canManage()) { root.append(card('Phone', emptyState('Owners and managers only', 'Ask an owner for access.'))); return; }
  const allowed = SECTIONS.filter(([, , lvl]) => lvl === 'manager' || isOwner());
  const sec = allowed.some(([k]) => k === params.get('s')) ? params.get('s') : allowed[0][0];
  const nav = h('nav', {class: 'phone-nav', 'aria-label': 'Phone settings'}, ...allowed.map(([k, label]) => h('a', {href: '#/settings/phone?s=' + k, class: k === sec ? 'active' : '', text: label})));
  const body = h('div', {class: 'stack phone-body'});
  root.append(h('div', {class: 'phone-settings'}, nav, body));
  await PHONE[sec](body, STATUS);
};
const PHONE = {};
const saveSection = (section, values, msg = 'Saved') => api('comms/config', 'POST', {section, values}).then(r => { STATUS = r; toast(msg); return r; });
const timeIn = v => h('input', {type: 'time', value: v, required: true});
const numIn = (v, min, max) => h('input', {type: 'number', value: v, min, max, step: 1, required: true});
const check = (label, checked, hint) => { const i = h('input', {type: 'checkbox', checked}); return {i, node: h('label', {class: 'field check'}, i, h('span', null, h('span', {text: label}), hint ? h('div', {class: 'hint', text: hint}) : null))}; };

PHONE.setup = async (body, st) => {
  const step = (n, title, done, ...content) => h('div', {class: 'card wizard-step' + (done ? ' done' : '')}, h('div', {class: 'card-head'}, h('h3', null, h('span', {class: 'step-num', text: done ? '✓' : String(n)}), h('span', {text: title}))), h('div', {class: 'card-body stack-sm'}, ...content));
  // Progress at a glance: what's done and what's next.
  const done = [!!st.connected, !!st.number, !!st.texting?.ready];
  const next = ['Connect your Twilio account', 'Choose the business phone number', 'Register for business texting', 'Test a call and a text'][done.indexOf(false) === -1 ? 3 : done.indexOf(false)];
  const bar = h('div', {class: 'progress'}, h('span')); bar.firstChild.style.width = Math.round(done.filter(Boolean).length / 3 * 100) + '%';
  body.append(card('Phone setup', h('div', {class: 'card-body stack'}, h('div', {class: 'goal-row'}, h('strong', {text: done.filter(Boolean).length + ' of 3 steps done'}), h('span', {class: 'cell-sub', text: 'Next: ' + next})), bar,
    h('p', {class: 'cell-sub', text: 'Calls work as soon as a number is chosen; texts start once carriers approve your registration. Moving the Grasshopper number is a separate step you start yourself when ready (Settings → Phone → Grasshopper move) — Jobfather never starts a transfer or buys anything.'}))));
  // 1. Account
  const sid = h('input', {autocomplete: 'off', spellcheck: false, placeholder: 'AC…', maxLength: 34}), tok = h('input', {type: 'password', autocomplete: 'off', placeholder: '32-character Auth Token', maxLength: 32});
  const connectForm = simpleForm([h('div', {class: 'row2'}, field('Account SID', sid), field('Auth Token', tok, 'Stored encrypted. Never shown again.'))], st.connected ? 'Reconnect' : 'Connect Twilio', async () => {
    await api('comms/connect', 'POST', {accountSid: sid.value.trim(), authToken: tok.value.trim()}); toast('Twilio connected'); route();
  });
  body.append(step(1, 'Connect your Twilio account', st.connected,
    st.connected ? props([['Account', (st.accountName || '') + ' · ' + (st.accountType || '')], ['Account SID', st.accountSidHint], ['Connected', fmtDateTime(st.connectedAt)], ['Browser calling', st.browserCalling ? 'Ready' : 'Not available']]) : steps([
      ['Create an account at ', ext('https://www.twilio.com/try-twilio', 'twilio.com'), ' (or sign in).'],
      'Upgrade it from a trial (Console → Billing → Upgrade). Trial accounts can only call and text numbers you verify, and play a trial message.',
      'On the Console home page, copy the Account SID and Auth Token into the boxes below.',
      'Under Console → Voice → Settings → Geo permissions, leave only United States and Canada enabled (protects against toll fraud).']),
    st.connected ? h('details', null, h('summary', {text: 'Reconnect with new credentials'}), connectForm) : connectForm,
    st.connected ? h('div', {class: 'actions'}, btn('Test connection', () => act(async () => { const r = await api('comms/test', 'POST', {}); toast('Connected to ' + r.account.name + ' · ' + r.numbers + ' number(s)'); }), 'sm'),
      btn('Disconnect', () => { if (confirm('Disconnect Twilio? Calls and texts to the business number will stop reaching Jobfather.')) act(async () => { await api('comms/disconnect', 'POST', {}); toast('Disconnected'); route(); }); }, 'sm danger')) : null));
  if (!st.connected) return;
  // 2. Number
  const numbersBox = h('div', null, h('p', {class: 'muted', text: 'Loading numbers…'}));
  body.append(step(2, 'Choose the business phone number', !!st.number,
    h('p', {class: 'muted', text: 'Start with a temporary Twilio number to test everything. After your Grasshopper number is transferred, pick it here — no code changes needed.'}),
    steps([['To get a temporary number: Twilio Console → Phone Numbers → Buy a number (a local 585 number with Voice + SMS, about $1.15/month). Jobfather never buys numbers for you.']]),
    numbersBox,
    h('details', null, h('summary', {text: 'Webhook addresses (set automatically)'}), props(Object.entries({'Incoming calls': st.webhooks.voice, 'Call fallback': st.webhooks.voiceFallback, 'Call status': st.webhooks.callStatus, 'Incoming texts': st.webhooks.sms, 'Text fallback': st.webhooks.smsFallback, 'Text status': st.webhooks.smsStatus, 'Browser calling (TwiML App)': st.webhooks.browserVoice, 'Spending alerts': st.webhooks.usageAlert}).map(([k, v]) => [k, copyRow(v)])))));
  api('comms/numbers').then(nums => {
    if (!nums.length) { numbersBox.replaceChildren(h('div', {class: 'note warn', text: 'No numbers in this Twilio account yet. Buy a temporary number first (see above).'})); return; }
    const sel = select(nums.map(n => [n.sid, fmtPhone(n.number) + (n.capabilities.sms ? '' : ' (no SMS)')]), nums.find(n => n.number === st.number)?.sid || '', 'Choose a number');
    numbersBox.replaceChildren(simpleForm([field('Business number', sel)], st.number ? 'Switch to this number' : 'Use this number', async () => { if (!sel.value) throw new Error('Choose a number'); await api('comms/number', 'POST', {numberSid: sel.value}); toast('Number set up — calls and texts now come to Jobfather'); route(); }));
  }).catch(e => numbersBox.replaceChildren(h('div', {class: 'form-error', text: e.message})));
  if (!st.number) return;
  // 3. Texting registration
  const reg = st.texting.registration;
  const confirmBox = h('details', null, h('summary', {text: 'Registration approved somewhere Jobfather can’t see? Confirm manually'}));
  const cf = h('input', {placeholder: 'I confirm this number is registered for business texting'}), note = h('input', {placeholder: 'Where/when it was approved (campaign ID)'});
  confirmBox.append(simpleForm([field('Type exactly: I confirm this number is registered for business texting', cf), field('Details', note)], 'Confirm registration', async () => { await api('comms/registration/confirm', 'POST', {confirm: cf.value.trim(), note: note.value}); toast('Registration confirmed'); route(); }));
  body.append(step(3, 'Register for business texting (A2P 10DLC)', st.texting.ready,
    h('div', {class: 'actions'}, statusBadge(reg?.status === 'approved' || !!st.texting.override, st.texting.override ? 'Confirmed by owner' : 'Approved', reg ? ({pending: 'Pending review', failed: 'Rejected', not_registered: 'Not registered'}[reg.status] || 'Unknown') : 'Not checked'), btn('Check status', () => act(async () => { await api('comms/registration/refresh', 'POST', {}); route(); }), 'sm')),
    reg ? h('div', {class: 'cell-sub', text: reg.detail + ' · checked ' + fmtDateTime(reg.checkedAt)}) : null,
    h('p', {class: 'muted', text: 'US carriers block business texts from unregistered numbers. Until this is approved, Jobfather will not send any texts (calls work right away).'}),
    steps(['Twilio Console → Messaging → Regulatory compliance → A2P 10DLC: register your brand (Sole Proprietor or Low-Volume Standard; about $4–$44 one-time).', 'Create a campaign (use case “Customer care” or “Mixed”): describe appointment reminders, quotes, invoices and replies; paste your website’s texting consent text as the opt-in description. Campaign vetting is about $15 one-time plus $1.50–$10/month.', 'Add the business number to the campaign’s Messaging Service. Approval usually takes a few days to a few weeks, then click Check status.']),
    st.texting.override ? btn('Clear manual confirmation', () => act(async () => { await api('comms/registration/confirm', 'POST', {clear: true}); route(); }), 'sm ghost') : confirmBox));
  // 4. Test
  const to = h('input', {type: 'tel', placeholder: 'Your cell number'});
  body.append(step(4, 'Test calls and texts', false,
    h('p', {class: 'muted', text: 'Each test costs a few cents. Browser calling asks for microphone access.'}),
    h('div', {class: 'actions'}, btn('Test browser calling', () => act(async () => { await Phone.init(); if (Phone.error) throw new Error(Phone.error); toast(Phone.ready ? 'Browser is ready to receive calls' : 'Calling component loaded'); paintPhoneState(); }), 'sm', 'mic')),
    h('div', {class: 'row2'}, field('Send a test text / call to', to), h('div', {class: 'actions end'}, btn('Send test text', () => act(async () => { await api('comms/test-sms', 'POST', {to: to.value}); toast('Test text sent'); }), 'sm'), btn('Test call (rings your cell first)', () => act(async () => { await api('comms/test-call', 'POST', {to: to.value}); toast('Your cell will ring'); }), 'sm')))));
};

PHONE.calls = async (body, st) => {
  const c = st.config.calls, hours = st.config.hours;
  const days = [['mon', 'Monday'], ['tue', 'Tuesday'], ['wed', 'Wednesday'], ['thu', 'Thursday'], ['fri', 'Friday'], ['sat', 'Saturday'], ['sun', 'Sunday']];
  const rows = {};
  const tz = h('input', {value: hours.tz, required: true});
  const grid = h('div', {class: 'hours-grid'}, ...days.map(([k, label]) => { const d = hours.days[k]; const o = timeIn(d.open), cl = timeIn(d.close), closed = h('input', {type: 'checkbox', checked: d.closed}); rows[k] = {o, cl, closed}; return h('div', {class: 'hours-row'}, h('strong', {text: label}), o, h('span', {text: 'to'}), cl, h('label', {class: 'field check'}, closed, h('span', {text: 'Closed'}))); }));
  body.append(card('Business hours', h('div', {class: 'card-body'}, simpleForm([field('Time zone', tz, 'e.g. America/New_York'), grid], 'Save hours', async () => { await saveSection('hours', {tz: tz.value.trim(), days: Object.fromEntries(Object.entries(rows).map(([k, r]) => [k, {open: r.o.value, close: r.cl.value, closed: r.closed.checked}]))}); }))));
  const strategy = select([['simultaneous', 'Ring everyone at once'], ['sequential', 'Ring one after another']], c.ringStrategy, 'Ringing');
  const timeout = numIn(c.ringTimeout, 10, 60), afterHours = select([['voicemail', 'Send to voicemail'], ['forward', 'Ring forwarding numbers anyway']], c.afterHours, 'After hours');
  const browsers = check('Ring employees’ browsers (Jobfather open)', c.ringBrowsers, 'Each employee can turn this off for their own account.');
  const inbound = check('Accept incoming calls', c.inboundEnabled), outbound = check('Allow outgoing calls', c.outboundEnabled);
  const fwd = c.forwardNumbers.map(f => ({label: h('input', {value: f.label, maxLength: 60, placeholder: 'Label'}), number: h('input', {type: 'tel', value: f.number})}));
  const fwdBox = h('div', {class: 'stack-sm'});
  const paintFwd = () => fwdBox.replaceChildren(...fwd.map((f, i) => h('div', {class: 'row2'}, f.label, h('div', {class: 'copy-row'}, f.number, btn('Remove', () => { fwd.splice(i, 1); paintFwd(); }, 'sm ghost')))), fwd.length < 5 ? btn('Add forwarding number', () => { fwd.push({label: h('input', {maxLength: 60, placeholder: 'Label (e.g. Truck phone)'}), number: h('input', {type: 'tel'})}); paintFwd(); }, 'sm', 'plus') : null);
  paintFwd();
  body.append(card('Call routing', h('div', {class: 'card-body'}, simpleForm([inbound.node, outbound.node, h('div', {class: 'row2'}, field('Ringing', strategy), field('Ring for (seconds)', timeout)), browsers.node, field('After hours', afterHours),
    h('div', {class: 'field'}, h('label', {text: 'Extra numbers to ring (employees’ own cells are set under Employee access)'}), fwdBox)], 'Save routing', async () => {
    await saveSection('calls', {inboundEnabled: inbound.i.checked, outboundEnabled: outbound.i.checked, ringStrategy: strategy.value, ringTimeout: Number(timeout.value), ringBrowsers: browsers.i.checked, afterHours: afterHours.value, forwardNumbers: fwd.filter(f => f.number.value.trim()).map(f => ({label: f.label.value, number: f.number.value}))});
  }))));
  const gr = {}; const greet = (key, mediaKey, label) => { const t = h('textarea', {rows: 2, maxLength: 600, value: c[key]}); gr[key] = t; const up = h('input', {type: 'file', accept: 'audio/mpeg,audio/wav', onchange: e => act(async () => { const f = e.target.files[0]; if (!f) return; await api('comms/greeting', 'POST', {field: mediaKey, contentType: f.type || 'audio/mpeg', data: await fileToBase64(f)}); toast('Recording uploaded'); route(); })});
    return h('div', {class: 'field'}, h('label', {text: label}), t, h('div', {class: 'actions'}, c[mediaKey] ? h('span', {class: 'badge b-green', text: 'Using uploaded recording'}) : h('span', {class: 'cell-sub', text: 'Read aloud by a natural voice, or upload your own MP3/WAV:'}), up, c[mediaKey] ? btn('Use text instead', () => act(async () => { await api('comms/greeting', 'POST', {field: mediaKey, remove: true}); route(); }), 'sm ghost') : null)); };
  const vm = check('Voicemail', c.voicemailEnabled), tr = check('Transcribe voicemails (about $0.05 per minute)', c.transcription, 'English only, voicemails up to 2 minutes. Optional — leave off to save money.');
  const rec = check('Record calls (about $0.0025 per minute + storage)', c.recording, 'Callers hear the disclosure below before connecting; people you call hear it when they answer.');
  const menu = check('Phone menu: “Press 1 for our team, 2 to leave a message”', c.menuEnabled, 'Free keypad menu. Off by default.');
  const vmLen = numIn(c.voicemailMaxSeconds, 30, 300);
  body.append(card('Greetings, voicemail & recording', h('div', {class: 'card-body'}, simpleForm([greet('greeting', 'greetingMediaToken', 'Greeting (business hours)'), greet('afterHoursGreeting', 'afterHoursMediaToken', 'After-hours greeting'), greet('voicemailGreeting', 'voicemailMediaToken', 'Voicemail greeting (no one answered)'),
    vm.node, field('Longest voicemail (seconds)', vmLen), tr.node, rec.node, (() => { const t = h('textarea', {rows: 2, maxLength: 600, value: c.recordingDisclosure}); gr.recordingDisclosure = t; return field('Recording disclosure', t, 'Some states require everyone on the call to consent to recording.'); })(),
    menu.node, (() => { const t = h('textarea', {rows: 2, maxLength: 600, value: c.menuPrompt}); gr.menuPrompt = t; return field('Menu prompt', t); })()], 'Save greetings & voicemail', async () => {
    await saveSection('calls', {greeting: gr.greeting.value, afterHoursGreeting: gr.afterHoursGreeting.value, voicemailGreeting: gr.voicemailGreeting.value, recordingDisclosure: gr.recordingDisclosure.value, menuPrompt: gr.menuPrompt.value, voicemailEnabled: vm.i.checked, voicemailMaxSeconds: Number(vmLen.value), transcription: tr.i.checked, recording: rec.i.checked, menuEnabled: menu.i.checked});
  }))));
  const intl = check('Allow international calls and texts', c.allowInternational, 'Off by default to prevent toll fraud. Premium (900/976) numbers are always blocked.');
  const minutes = numIn(c.maxCallMinutesPerDay, 10, 5000);
  body.append(card('Outgoing call safeguards', h('div', {class: 'card-body'}, simpleForm([intl.node, field('Outgoing call minutes per day (all employees)', minutes)], 'Save safeguards', async () => { await saveSection('calls', {allowInternational: intl.i.checked, maxCallMinutesPerDay: Number(minutes.value)}); }))));
};

PHONE.texting = async (body, st) => {
  const m = st.config.messaging;
  const en = check('Texting enabled', m.enabled), strict = check('Require recorded consent before automated service texts', m.requireExplicitTransactionalConsent, 'Off: customers who gave you their number can get service texts (appointments, invoices). Marketing texts always require recorded consent.');
  const qs1 = timeIn(m.quietStart), qe = timeIn(m.quietEnd), perDay = numIn(m.maxPerDay, 1, 5000), perContact = numIn(m.maxPerContactPerDay, 1, 50), footer = h('input', {value: m.optOutFooter, maxLength: 80});
  body.append(card('Texting rules', h('div', {class: 'card-body'}, simpleForm([en.node, h('div', {class: 'row2'}, field('Quiet hours start', qs1, 'Automated texts wait until quiet hours end (business time zone).'), field('Quiet hours end', qe)), h('div', {class: 'row2'}, field('Max texts per day (all)', perDay), field('Max texts per customer per day', perContact)), strict.node, field('Opt-out footer', footer, 'Added to marketing texts and to the first automated text a customer receives.')], 'Save texting rules', async () => {
    await saveSection('messaging', {enabled: en.i.checked, quietStart: qs1.value, quietEnd: qe.value, maxPerDay: Number(perDay.value), maxPerContactPerDay: Number(perContact.value), requireExplicitTransactionalConsent: strict.i.checked, optOutFooter: footer.value});
  }))), h('div', {class: 'note', text: 'STOP, UNSUBSCRIBE, CANCEL, END and QUIT replies opt a number out immediately: queued texts are cancelled and nothing more is sent until they text START. Consent changes are logged.'}));
};
PHONE.team = async (body, st) => {
  const rows = st.users.map(u => {
    const lvl = select([['none', 'No phone access'], ['agent', 'Calls & texts'], ['manager', 'Calls, texts, recordings, automations']], u.role === 'owner' ? 'manager' : u.comm_access, 'Access');
    if (u.role === 'owner') lvl.disabled = true;
    const cell = h('input', {type: 'tel', value: fmtPhone(u.forward_phone || ''), placeholder: 'Personal cell (optional)'});
    const ring = h('input', {type: 'checkbox', checked: !!u.ring_browser});
    return h('li', {class: 'team-row'}, two((u.name || u.username) + (u.role === 'owner' ? ' (owner — full access)' : ''), '@' + u.username), lvl, cell, h('label', {class: 'field check'}, ring, h('span', {text: 'Ring browser'})),
      btn('Save', () => act(async () => { await api('comms/employees/' + u.id, 'POST', {...(u.role === 'owner' ? {} : {comm_access: lvl.value}), forward_phone: cell.value.trim() || null, ring_browser: ring.checked}); toast('Saved'); }), 'sm'));
  });
  body.append(card('Employee access', h('ul', {class: 'list-plain team'}, ...rows)), h('div', {class: 'note', text: 'Incoming calls ring everyone with access whose browser is open, plus their personal cell if entered (calls arrive showing the customer’s number; texts and callbacks still use the business number). Phones can’t ring a web app in the background reliably — add a cell number for anyone who needs to catch calls on the road. “Call my cell first” also uses this number.'}));
};
PHONE.automations = async (body) => {
  const list = await api('comms/automations');
  const vars = 'Fields: {{first_name}} {{customer_name}} {{company}} {{company_phone}} {{date}} {{time}} {{address}} {{job_title}} {{eta}} {{quote_number}} {{quote_total}} {{quote_link}} {{invoice_number}} {{invoice_balance}} {{pay_link}} {{pay_link_sentence}} {{payment_amount}} {{review_link}}';
  body.append(h('div', {class: 'note', text: 'Automations send texts from the business number when things happen in Jobfather. Each one respects consent, STOP, quiet hours, daily limits and per-client exclusions, and never sends the same message twice. Nothing sends until texting registration is approved. ' + vars}));
  for (const a of list) {
    const on = h('input', {type: 'checkbox', checked: a.enabled});
    const tpl = h('textarea', {rows: 3, maxLength: 1000, value: a.template});
    const timing = Object.entries(a.timing).map(([k, v]) => { const i = numIn(v, 0, 8760); return {k, i, node: field({delayMinutes: 'Delay (minutes)', hoursBefore: 'Hours before appointment', afterDays: 'Days after', repeatDays: 'Repeat every (days)', maxRepeats: 'Max reminders', afterHours: 'Hours after completion'}[k] || k, i)}; });
    const stats = Object.entries(a.last30Days).map(([k, n]) => n + ' ' + k).join(' · ') || 'none';
    body.append(h('div', {class: 'card'}, h('div', {class: 'card-head'}, h('label', {class: 'field check auto-head'}, on, h('span', null, h('strong', {text: a.label}), h('div', {class: 'cell-sub', text: a.trigger + ' · ' + (a.category === 'marketing' ? 'Marketing (needs consent)' : 'Service message')}))), h('a', {class: 'btn sm ghost', href: '#/settings/phone?' + qs({s: 'automations', log: a.key}), text: 'Log'})),
      h('div', {class: 'card-body'}, simpleForm([field('Message', tpl), timing.length ? h('div', {class: 'row2'}, ...timing.map(t => t.node)) : null, h('div', {class: 'cell-sub', text: 'Last 30 days: ' + stats})].filter(Boolean), 'Save', async () => {
        await api('comms/automations/' + a.key, 'POST', {enabled: on.checked, template: tpl.value, timing: Object.fromEntries(timing.map(t => [t.k, Number(t.i.value)]))}); toast(a.label + (on.checked ? ' on' : ' off'));
      }))));
  }
  const key = new URLSearchParams(location.hash.split('?')[1] || '').get('log');
  const log = await api('comms/outbox?' + qs({automation: key || null}));
  body.append(card('Delivery log' + (key ? ' · ' + key : ''), log.length ? h('div', {class: 'table-wrap'}, h('table', null, h('thead', null, h('tr', null, ...['When', 'To', 'Automation', 'Status', 'Message', ''].map(t => h('th', {text: t})))),
    h('tbody', null, ...log.map(o => h('tr', null, h('td', {text: fmtDateTime(o.sent_at || o.scheduled_at)}), h('td', null, two(o.customer_name || '', fmtPhone(o.to_phone))), h('td', {text: o.automation_key || 'typed'}), h('td', null, h('span', {class: 'badge ' + ({sent: 'b-blue', delivered: 'b-green', failed: 'b-red', skipped: 'b-gray', queued: 'b-amber', cancelled: 'b-gray'}[o.status] || 'b-gray'), text: o.status}), o.reason ? h('div', {class: 'cell-sub', text: o.reason}) : null), h('td', {class: 'log-body', text: o.body}),
      h('td', null, o.status === 'queued' ? btn('Cancel', () => act(async () => { await api('comms/outbox/' + o.id + '/cancel', 'POST', {}); route(); }), 'sm ghost') : ['failed', 'skipped'].includes(o.status) ? btn('Retry', () => act(async () => { await api('comms/outbox/' + o.id + '/retry', 'POST', {}); route(); }), 'sm ghost') : null)))))) : emptyState('Nothing sent yet', 'Automated and typed texts are logged here with their delivery status.')));
};
PHONE.usage = async (body) => {
  const r = await api('comms/usage');
  const u = r.usage, d = n => '$' + Number(n || 0).toFixed(2);
  for (const a of r.alerts) body.append(h('div', {class: 'note warn', text: a}));
  body.append(h('div', {class: 'grid kpis'},
    h('div', {class: 'card kpi'}, h('span', {text: 'Estimated this month'}), h('strong', {class: 'mono', text: d(r.estimate.totalDollars)}), h('small', {text: 'Jobfather’s estimate'})),
    h('div', {class: 'card kpi'}, h('span', {text: 'Twilio reports'}), h('strong', {class: 'mono', text: r.actual ? d(r.actual.totalDollars) : '—'}), h('small', {text: r.actual ? 'Actual charges so far' : (r.actualError || 'Not connected')})),
    h('div', {class: 'card kpi'}, h('span', {text: 'Call minutes'}), h('strong', {class: 'mono', text: String(u.inboundMinutes + u.outboundMinutes + u.bridgeMinutes)}), h('small', {text: u.inboundMinutes + ' in · ' + (u.outboundMinutes + u.bridgeMinutes) + ' out'})),
    h('div', {class: 'card kpi'}, h('span', {text: 'Texts'}), h('strong', {class: 'mono', text: String(u.smsSegments + u.mmsMessages)}), h('small', {text: u.smsSegments + ' SMS segments · ' + u.mmsMessages + ' MMS'}))));
  body.append(card('Estimate breakdown (this month)', h('div', null, h('div', {class: 'table-wrap'}, h('table', null, h('tbody', null, ...r.estimate.lines.map(l => h('tr', null, h('td', {text: l.label}), h('td', {class: 'num', text: d(l.dollars)}))), h('tr', null, h('td', null, h('strong', {text: 'Total estimate'})), h('td', {class: 'num'}, h('strong', {text: d(r.estimate.totalDollars)})))))),
    h('div', {class: 'card-body'}, h('p', {class: 'cell-sub', text: 'Also used: recording ' + u.recordingMinutes + ' min · transcription ' + u.transcriptionMinutes + ' min · browser calling ' + u.browserMinutes + ' min.'}), h('p', {class: 'cell-sub', text: r.disclaimer})))));
  body.append(card('History', h('div', {class: 'table-wrap'}, h('table', null, h('thead', null, h('tr', null, h('th', {text: 'Month'}), h('th', {class: 'num', text: 'Estimate'}), h('th', {class: 'num', text: 'Twilio actual'}))), h('tbody', null, ...r.history.map(x => h('tr', null, h('td', {text: x.month}), h('td', {class: 'num', text: x.estimateDollars == null ? '—' : d(x.estimateDollars)}), h('td', {class: 'num', text: x.actualDollars == null ? '—' : d(x.actualDollars)}))))))));
  if (isOwner()) {
    const alert = numIn(r.budget.monthlyAlertDollars ?? '', 1, 100000), stop = numIn(r.budget.hardStopAutomationsDollars ?? '', 1, 100000);
    alert.required = false; stop.required = false;
    body.append(card('Spending alerts & limits', h('div', {class: 'card-body'}, simpleForm([field('Alert me when spend this month reaches ($)', alert, 'Also creates a real Twilio usage alert, so Twilio notifies Jobfather even for usage outside the app.'), field('Pause automated texts when the estimate reaches ($)', stop, 'Typed messages and calls keep working. Leave empty for no pause.'), r.budget.alertTriggerError ? h('div', {class: 'form-error', text: 'Twilio alert not created: ' + r.budget.alertTriggerError}) : null].filter(Boolean), 'Save limits', async () => {
      await saveSection('budget', {monthlyAlertDollars: alert.value ? Number(alert.value) : null, hardStopAutomationsDollars: stop.value ? Number(stop.value) : null}); route();
    }), h('div', {class: 'note', text: 'Important: these limits pause Jobfather features but cannot stop Twilio from charging for usage. For a hard cap, keep a small prepaid balance in Twilio with auto-recharge off.'}))));
    const priceIns = Object.entries(r.prices).map(([k, v]) => ({k, i: h('input', {type: 'number', step: '0.0001', min: 0, value: v})}));
    body.append(h('details', {class: 'card card-body'}, h('summary', {text: 'Price list used for estimates (edit to match twilio.com/pricing)'}), simpleForm([h('div', {class: 'row2'}, ...priceIns.map(p => field(p.k, p.i)))], 'Save prices', async () => { await saveSection('prices', Object.fromEntries(priceIns.map(p => [p.k, Number(p.i.value)]))); route(); })));
  }
};
PHONE.retention = async (body, st) => {
  const r = st.config.retention;
  const f = {recordingsDays: numIn(r.recordingsDays, 1, 3650), voicemailDays: numIn(r.voicemailDays, 1, 3650), messagesDays: numIn(r.messagesDays, 30, 3650), callLogDays: numIn(r.callLogDays, 30, 3650), webhookDays: numIn(r.webhookDays, 7, 365)};
  body.append(card('Data retention', h('div', {class: 'card-body'}, simpleForm([h('div', {class: 'row2'}, field('Call recordings (days)', f.recordingsDays), field('Voicemails (days)', f.voicemailDays)), h('div', {class: 'row2'}, field('Text messages (days)', f.messagesDays), field('Call history (days)', f.callLogDays)), field('Technical event log (days)', f.webhookDays)], 'Save retention', async () => {
    await saveSection('retention', Object.fromEntries(Object.entries(f).map(([k, i]) => [k, Number(i.value)])));
  }), h('div', {class: 'actions'}, btn('Apply now', () => act(async () => { const x = await api('comms/retention/run', 'POST', {}); toast('Removed ' + (x?.recordings || 0) + ' expired recordings'); }), 'sm')), h('p', {class: 'cell-sub', text: 'Expired recordings are deleted from Twilio too (saves storage fees). Runs automatically once a day.'}))));
};
PHONE.ai = async (body, st) => {
  const ai = st.config.ai;
  const faq = (ai.faq || []).map(x => ({q: h('input', {value: x.q, maxLength: 200}), a: h('textarea', {rows: 2, value: x.a, maxLength: 600})}));
  const box = h('div', {class: 'stack-sm'});
  const paint = () => box.replaceChildren(...faq.map((x, i) => h('div', {class: 'subform'}, field('Question', x.q), field('Answer', x.a), btn('Remove', () => { faq.splice(i, 1); paint(); }, 'sm ghost'))), btn('Add question', () => { faq.push({q: h('input', {maxLength: 200}), a: h('textarea', {rows: 2, maxLength: 600})}); paint(); }, 'sm', 'plus'));
  paint();
  body.append(card('AI receptionist (future, off)', h('div', {class: 'card-body stack-sm'}, statusBadge(false, '', 'Off — no paid AI service connected'),
    h('p', {text: 'Prepared for a future AI receptionist that answers calls, collects name, address, what needs removal and preferred dates, answers common questions, creates a request and can transfer to your team.'}),
    h('p', {class: 'muted', text: 'It stays off: Jobfather does not include or activate any paid AI service, and turning one on will require your explicit approval. Until then calls use your greeting, the optional keypad menu and voicemail.'}),
    simpleForm([h('div', {class: 'field'}, h('label', {text: 'Frequently asked questions (ready for when it’s enabled)'}), box)], 'Save questions', async () => { await saveSection('ai', {faq: faq.map(x => ({q: x.q.value, a: x.a.value}))}); }))));
};
const MIGRATION = [
  ['twilio_account', 'Twilio account created, upgraded from trial, Geo permissions limited to US/Canada', 'Step 1 of Setup.'],
  ['temp_number', 'Temporary Twilio number bought and selected in Jobfather', 'Test everything on this number first.'],
  ['a2p', 'Business texting registration (A2P 10DLC) approved for the temporary number’s Messaging Service', 'Takes days to weeks; start early.'],
  ['tested', 'Calls (browser, cell forwarding, voicemail) and texts tested end to end on the temporary number', ''],
  ['gh_info', 'Grasshopper account details gathered: account holder name, service address, account number, transfer PIN, latest bill (PDF)', 'Grasshopper support or the account portal provides these.'],
  ['portable', 'Number portability checked in Twilio (Console → Phone Numbers → Port & Host → Port a number)', 'Twilio confirms the number can move.'],
  ['loa', 'Port request and Letter of Authorization submitted in Twilio — ONLY after you approve', 'Free with Twilio; usually 1–4 weeks. Keep Grasshopper active until done.'],
  ['export', 'Grasshopper history exported: voicemails (download), call logs and texts (export from the Grasshopper app/portal where available)', 'Grasshopper does not offer an API; history cannot be imported automatically.'],
  ['ported', 'Port completed: number appears in Twilio; added to the A2P campaign’s Messaging Service', ''],
  ['switched', 'Ported number selected in Jobfather (Setup → step 2) and tested', 'No code changes or redeploy needed.'],
  ['cancel', 'Grasshopper cancelled — ONLY after you approve and the ported number is confirmed working', 'Cancelling before the port completes can lose the number.'],
];
PHONE.migration = async (body, st) => {
  const state = st.config.migration || {};
  body.append(h('div', {class: 'note', text: 'Checklist for moving your Grasshopper number to Twilio. Jobfather never buys numbers, starts a transfer or cancels Grasshopper — you do those steps, and only when you decide. Full guide: docs/PHONE-MIGRATION.md.'}));
  body.append(card('Grasshopper → Twilio', h('ul', {class: 'list-plain checklist'}, ...MIGRATION.map(([k, label, hint]) => {
    const done = !!state[k]?.done;
    return h('li', null, h('label', {class: 'field check'}, h('input', {type: 'checkbox', checked: done, onchange: e => act(async () => { await saveSection('migration', {step: k, done: e.target.checked}, e.target.checked ? 'Marked done' : 'Marked not done'); })}), h('span', null, h('span', {text: label}), hint ? h('div', {class: 'hint', text: hint}) : null, done ? h('div', {class: 'cell-sub', text: 'Done ' + fmtDate(state[k].at) + ' by ' + state[k].by}) : null)));
  }))));
};
PHONE.logs = async (body) => {
  const failed = await api('comms/webhooks/failed');
  body.append(card('Failed events', failed.length ? h('ul', {class: 'list-plain'}, ...failed.map(f => h('li', null, two(f.kind + ' · ' + fmtDateTime(f.created_at), f.error + ' · attempts ' + f.attempts)))) : emptyState('All clear', 'Calls, texts and status updates from Twilio are being processed normally.'),
    failed.length ? btn('Retry now', () => act(async () => { const r = await api('comms/webhooks/retry', 'POST', {}); toast('Recovered ' + r.recovered); route(); }), 'sm primary') : null),
    h('p', {class: 'cell-sub', text: 'Failed texts and status updates are retried automatically every 10 minutes (up to 5 times). Live calls always get a voicemail fallback if something goes wrong.'}));
};

/* ---------------- Start-up ---------------- */
await loadStatus();
// Settings tab for phone (owners and managers).
const origSettings = PAGES.settings;
PAGES.settings = async (root, tab, params) => {
  await origSettings(root, tab === 'phone' ? 'account' : tab, params);
  if (!canManage()) return;
  const nav = root.querySelector('.tabs');
  if (nav && !nav.querySelector('[href="#/settings/phone"]')) nav.insertBefore(h('a', {href: '#/settings/phone', class: tab === 'phone' ? 'active' : '', text: 'Phone'}), nav.children[2] || null);
  if (tab === 'phone') {
    nav.querySelectorAll('a').forEach(a => a.classList.toggle('active', a.getAttribute('href') === '#/settings/phone'));
    while (nav.nextSibling) nav.nextSibling.remove();
    await SETTINGS.phone(root, params);
  }
};
if (canUse()) {
  updateBadge(); setInterval(() => { if (document.visibilityState === 'visible') updateBadge(); }, 60000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') updateBadge(); });
  if (STATUS?.browserCalling && Phone.wantsIncoming()) setTimeout(() => Phone.init(), 1500);
}
window.JFComms = {contactButtons, clientTimeline, onMyWayButton, integrationCard, Phone};
