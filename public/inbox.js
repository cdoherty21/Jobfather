// Communications → Email: client replies from the connected Gmail (opt-in), with reply-in-thread. Works even when
// the phone line isn't set up or the person has no phone access. Uses window.JF helpers.
const {h, icon, api, toast, openDrawer, field, btn, card, pageHead, PAGES, route, emptyState, enc, act, fmtDateTime} = window.JF;
const me = () => window.JF.me();
const phoneOff = () => (me()?.featuresOff || []).includes('phone');

const baseComms = PAGES.comms;
PAGES.comms = async (root, id, params) => {
  const view = params.get('view');
  if (view === 'email' || (!id && !view && phoneOff())) return emailView(root);
  await baseComms(root, id, params);
  // Add the Email tab (with the unread count) next to Messages / Calls / Voicemail.
  const tabs = root.querySelector('.comms-tabs');
  const ib = await api('inbox?unread=1').catch(() => null);
  const link = h('a', {href: '#/comms?view=email'}, icon('mail'), h('span', {text: 'Email'}), ib?.unread ? h('span', {class: 'nav-badge', text: String(ib.unread)}) : '');
  if (tabs) tabs.append(link);
  else root.querySelector('.page-head')?.after(h('nav', {class: 'subtabs'}, link));
};

async function emailView(root) {
  const r = await api('inbox');
  const owner = me()?.role === 'owner';
  root.append(pageHead('Communications', 'Client email replies', phoneOff() ? '' : h('a', {class: 'btn', href: '#/comms', text: 'Calls & texts'})));
  if (!r.enabled) {
    root.append(card('Bring client email replies into Jobfather', h('div', {class: 'card-body stack'},
      h('p', {text: 'When a client replies to a quote, invoice or message you emailed from Jobfather, their reply can show up here and on their client page, and you can answer from here. Only mail from your clients is kept; other mail stays in Gmail.'}),
      h('ul', {class: 'muted'}, h('li', {text: 'Uses your connected Google account (free). Google asks you to allow “Read your email”.'}), h('li', {text: 'Make sure Settings → Company → Email is the same Gmail address (or empty), so replies come back to it.'})),
      owner ? h('a', {class: 'btn primary', href: '/oauth/google/start?replies=1', text: 'Turn on email replies'}) : h('p', {class: 'cell-sub', text: 'Ask an owner to turn this on.'}))));
    if (!r.items.length) return;
  }
  const items = r.items;
  if (!items.length) { root.append(card('Email', emptyState('No replies yet', r.state?.startedAt ? 'Checking Gmail every 10 minutes since ' + fmtDateTime(r.state.startedAt) + '.' : 'Replies show up within about 10 minutes.'))); return; }
  root.append(card('Email' + (r.unread ? ' · ' + r.unread + ' new' : ''), h('ul', {class: 'list-plain email-list'}, ...items.map(e => h('li', {class: e.read_at ? '' : 'unread'},
    h('div', {class: 'grow'}, h('div', {class: 'cell-main'}, e.customer_id ? h('a', {href: '#/clients/' + enc(e.customer_id), text: e.customer_name || e.from_email}) : h('span', {text: e.from_email}), h('span', {class: 'cell-sub', text: ' · ' + fmtDateTime(e.created_at)})),
      h('div', {class: 'email-subject', text: e.subject}), h('p', {class: 'email-body', text: e.body || ''})),
    h('div', {class: 'actions'}, btn('Reply', () => replyDrawer(e), 'sm primary', 'mail'), e.read_at ? '' : btn('Mark read', () => act(async () => { await api('inbox/' + e.id + '/read', 'POST', {}); route(); }), 'sm')))))));
}
function replyDrawer(e) {
  openDrawer('Reply to ' + (e.customer_name || e.from_email), body => {
    const ta = h('textarea', {rows: 8, maxLength: 10000, required: true, placeholder: 'Write your reply…'});
    body.append(h('div', {class: 'note'}, h('strong', {text: e.subject}), h('p', {class: 'email-body', text: (e.body || '').slice(0, 600)})), field('Your reply', ta, 'Sent from your Gmail in the same conversation, and saved on the client’s page.'));
    return async () => { await api('inbox/' + e.id + '/reply', 'POST', {body: ta.value}); toast('Reply sent'); route(); };
  }, 'Send reply');
}
