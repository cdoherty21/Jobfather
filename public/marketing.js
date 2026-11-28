// Client email & preferences (on the client page) and the Marketing page: campaigns, review requests, referrals.
const {h, icon, api, toast, openDrawer, field, select, btn, card, props, pageHead, PAGES, route, emptyState, enc, qs, act, money, clientPicker} = window.JF;
const when = v => v ? new Date(/Z$/.test(v) ? v : v.replace(' ', 'T') + 'Z').toLocaleString(undefined, {month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit'}) : '';
const KIND = {manual: 'Email', quote: 'Quote', invoice: 'Invoice', automation: 'Automation', campaign: 'Campaign', review: 'Review request'};
const PREF = {any: 'No preference', text: 'Prefers texts', email: 'Prefers email', call: 'Prefers a call'};
const CONSENT = {unknown: 'Not asked', opted_in: 'Agreed', opted_out: 'Unsubscribed'};

/* ---------- Client page ---------- */
export async function clientCards(c, main, side) {
  const [prefs, emails] = await Promise.all([api('customers/' + enc(c.id) + '/preferences'), api('customers/' + enc(c.id) + '/emails')]);
  const sideCard = card('Contact & marketing', h('div', {class: 'card-body'}, props([
    ['Preference', PREF[prefs.contact_pref]],
    ['Marketing emails', CONSENT[prefs.email_marketing] + (prefs.email_marketing_at ? ' · ' + new Date(prefs.email_marketing_at.replace(' ', 'T') + 'Z').toLocaleDateString() : '')],
    ['Marketing texts', CONSENT[prefs.sms_marketing] || 'Not asked'],
    ['Referred by', prefs.referred_by ? h('a', {href: '#/clients/' + enc(prefs.referred_by), text: prefs.referred_by_name}) : '—'],
    prefs.referrals.length ? ['Has referred', prefs.referrals.map(r => r.name).join(', ')] : null]),
    h('div', {class: 'actions', style: 'margin-top:12px'}, c.email ? btn('Email', () => emailDrawer(c), 'sm', 'mail') : null, btn('Ask for review', () => reviewDrawer(c), 'sm'), btn('Edit', () => prefsDrawer(c, prefs), 'sm ghost', 'edit'))));
  side.append(sideCard);
  main.append(card('Emails', emails.length ? h('ul', {class: 'list-plain'}, ...emails.map(e => h('li', null, h('div', null, h('div', {class: 'cell-main', text: e.subject}), h('div', {class: 'cell-sub', text: (e.direction === 'in' ? ['From ' + (e.from_email || 'client'), when(e.created_at)] : [KIND[e.kind], e.to_email, e.by_name ? 'by ' + e.by_name : null, when(e.created_at)]).filter(Boolean).join(' · ')})),
    e.direction === 'in' ? h('a', {class: 'badge b-blue', href: '#/comms?view=email', text: e.read_at ? 'Received' : 'New reply'}) : h('span', {class: 'badge ' + (e.status === 'sent' ? 'b-green' : 'b-red'), text: e.status === 'sent' ? 'Sent' : 'Failed', title: e.error || ''}))))
    : emptyState('No emails yet', c.email ? 'Emails you send from Jobfather (quotes, invoices, messages) are listed here.' : 'Add an email address to this client to send emails.')));
}
function emailDrawer(c) {
  openDrawer('Email ' + c.name, async body => {
    const templates = (await api('comms/templates').catch(() => [])).filter(t => t.channel === 'email' || t.channel === 'both');
    const subject = h('input', {required: true, maxLength: 200}), text = h('textarea', {required: true, rows: 9, maxLength: 10000});
    if (templates.length) { const s = select(templates.map(t => [t.id, t.name]), null, 'Start from a template…'); s.onchange = () => { const t = templates.find(x => x.id === s.value); if (t) { subject.value = t.subject || ''; text.value = t.body; } }; body.append(field('Template', s)); }
    body.append(h('p', {class: 'cell-sub', text: 'To ' + c.email + '. Sent from your connected Gmail, so replies come to your inbox.'}), field('Subject', subject), field('Message', text, 'You can use {{first_name}}, {{company}}, {{company_phone}} and {{review_link}}.'));
    return async () => { await api('customers/' + enc(c.id) + '/email', 'POST', {subject: subject.value, body: text.value}); toast('Email sent'); route(); };
  }, 'Send email');
}
function prefsDrawer(c, p) {
  openDrawer('Contact & marketing', body => {
    const pref = select(Object.entries(PREF), p.contact_pref, 'Preference'), consent = select(Object.entries(CONSENT), p.email_marketing, 'Marketing emails');
    const source = h('input', {maxLength: 200, placeholder: 'e.g. Ticked the box on our flyer, asked in person on the job'});
    const srcWrap = field('How did they agree?', source, 'Required when recording consent. Kept with the date in the client’s history.'); const sync = () => { srcWrap.hidden = consent.value !== 'opted_in' || p.email_marketing === 'opted_in'; }; consent.onchange = sync; sync();
    const ref = clientPicker({allowNew: false}); if (p.referred_by) ref.setValue(p.referred_by);
    body.append(field('How they like to be contacted', pref), field('Marketing emails (offers, news)', consent), srcWrap,
      h('p', {class: 'cell-sub', text: 'Quotes, invoices and appointment messages are always allowed. Marketing emails only go to clients marked “Agreed”. Texting consent is managed on the Communications page.'}),
      field('Referred by (another client)', ref.input));
    if (p.consent_log.length) body.append(h('details', null, h('summary', {text: 'Consent history'}), h('ul', {class: 'list-plain compact'}, ...p.consent_log.map(l => h('li', {text: CONSENT[l.status] + ' — ' + l.source + ' · ' + when(l.created_at)})))));
    return async () => {
      const b = {contact_pref: pref.value};
      if (consent.value !== p.email_marketing) Object.assign(b, {email_marketing: consent.value, source: source.value.trim() || null});
      const refId = ref.hidden.value; if (refId && refId !== p.referred_by) b.referred_by = refId;
      await api('customers/' + enc(c.id) + '/preferences', 'POST', b); toast('Saved'); route();
    };
  }, 'Save');
}
function reviewDrawer(c, jobId) {
  openDrawer('Ask ' + c.name + ' for a review', async body => {
    const s = (await api('marketing/reviews')).settings;
    if (!s.reviewLink) { body.append(h('div', {class: 'note warn', text: 'Add your Google review link in Settings → Company first (Google Business Profile → “Ask for reviews” → copy link).'})); return async () => {}; }
    const ch = select([['email', 'Email' + (c.email ? '' : ' (no email on file)')], ['sms', 'Text' + (c.phone ? '' : ' (no phone on file)')]], c.email ? 'email' : 'sms', 'Send by');
    body.append(field('Send by', ch), h('p', {class: 'cell-sub', text: 'Uses your review message (Marketing → Reviews). Texts need the client’s texting consent. Each client is asked at most once every 90 days.'}));
    return async () => { await api('marketing/reviews', 'POST', {customerId: c.id, jobId, channel: ch.value}); toast('Review request sent'); route(); };
  }, 'Send');
}

/* ---------- Marketing page ---------- */
const TABS = [['campaigns', 'Campaigns'], ['reviews', 'Reviews'], ['referrals', 'Referrals']];
PAGES.marketing = async (root, id, params) => {
  const tab = TABS.some(([k]) => k === params.get('tab')) ? params.get('tab') : 'campaigns';
  root.append(pageHead('Marketing', 'Reviews, referrals and campaigns to your own clients — only to people who agreed to hear from you.', tab === 'campaigns' ? btn('New campaign', () => campaignForm(null), 'primary', 'plus') : null));
  const box = h('div', {class: 'card'}, h('div', {class: 'tabs'}, ...TABS.map(([k, l]) => h('a', {href: '#/marketing?tab=' + k, class: tab === k ? 'active' : '', text: l}))));
  root.append(box);
  if (tab === 'campaigns') {
    const list = await api('marketing/campaigns');
    const ST = {draft: ['Draft', 'gray'], sending: ['Sending', 'blue'], sent: ['Sent', 'green'], cancelled: ['Stopped', 'gray']};
    box.append(list.length ? h('ul', {class: 'list-plain'}, ...list.map(c => h('li', {class: 'link', onclick: () => campaignView(c.id)}, h('div', null, h('div', {class: 'cell-main', text: c.name}), h('div', {class: 'cell-sub', text: (c.channel === 'sms' ? 'Text' : 'Email') + (c.sent_at ? ' · sent ' + when(c.sent_at) + ' · ' + c.sent + ' delivered' + (c.queued ? ', ' + c.queued + ' still going out' : '') + (c.skipped ? ', ' + c.skipped + ' skipped' : '') : ' · draft')})),
      h('span', {class: 'badge b-' + ST[c.status][1], text: ST[c.status][0]}))))
      : emptyState('No campaigns yet', 'Send a seasonal offer or a “we miss you” note to past clients who agreed to hear from you.', btn('New campaign', () => campaignForm(null), 'primary', 'plus')));
    root.append(h('div', {class: 'note', text: 'Campaigns are never sent automatically. You preview exactly who will get it, then confirm. Clients who haven’t agreed, have unsubscribed or have no email/number are skipped, and every email includes an unsubscribe link. Large campaigns go out in small batches every 10 minutes.'}));
    return;
  }
  if (tab === 'reviews') {
    const r = await api('marketing/reviews');
    const s = r.settings;
    if (!s.reviewLink) box.append(h('div', {class: 'card-body'}, h('div', {class: 'note warn', text: 'Add your Google review link in Settings → Company to start asking for reviews.'})));
    const asked = new Set(r.history.map(x => x.customer_id));
    box.append(h('div', {class: 'card-head'}, h('h3', {text: 'Recently completed jobs'}), btn('Edit review message', () => reviewSettingsForm(s), 'sm ghost', 'edit')),
      r.candidates.length ? h('ul', {class: 'list-plain'}, ...r.candidates.map(x => h('li', null, h('div', null, h('div', {class: 'cell-main', text: x.name + ' — ' + x.title}), h('div', {class: 'cell-sub', text: 'Done ' + new Date(x.done_at).toLocaleDateString() + (x.last_asked ? ' · asked ' + when(x.last_asked) : asked.has(x.customer_id) ? ' · asked before' : '')})),
        x.last_asked ? h('span', {class: 'badge b-green', text: 'Asked'}) : btn('Ask for review', () => reviewDrawer({id: x.customer_id, name: x.name, email: x.email, phone: x.phone_e164}, x.job_id), 'sm'))))
        : emptyState('No recent jobs', 'Clients from jobs completed in the last 45 days appear here.'));
    root.append(card('Review requests sent', r.history.length ? h('ul', {class: 'list-plain'}, ...r.history.map(x => h('li', null, h('a', {href: '#/clients/' + enc(x.customer_id), text: x.name}), h('span', {class: 'cell-sub', text: (x.channel === 'sms' ? 'Text' : 'Email') + ' · ' + (x.by_name || '') + ' · ' + when(x.created_at) + (x.status === 'failed' ? ' · failed' : x.status === 'queued' ? ' · waiting for quiet hours to end' : '')}))))
      : emptyState('None yet', 'Each request you send is recorded here.')));
    root.lastChild.style.marginTop = '18px';
    return;
  }
  const refs = await api('marketing/referrals');
  box.append(refs.length ? h('div', {class: 'table-wrap'}, h('table', null, h('thead', null, h('tr', null, h('th', {text: 'Client'}), h('th', {class: 'num', text: 'Referred'}), h('th', {text: 'Who'}), h('th', {class: 'num', text: 'Invoiced from referrals'}))),
    h('tbody', null, ...refs.map(r => h('tr', null, h('td', null, h('a', {href: '#/clients/' + enc(r.id), text: r.name})), h('td', {class: 'num', text: String(r.referred)}), h('td', {class: 'cell-sub', text: r.names}), h('td', {class: 'num mono', text: money(r.sales)}))))))
    : emptyState('No referrals recorded', 'On a client’s page, open Contact & marketing → Edit and choose who referred them. Your best referrers show up here so you can thank them.'));
};
function reviewSettingsForm(s) {
  openDrawer('Review message', body => {
    const subj = h('input', {value: s.email_subject, maxLength: 200}), eb = h('textarea', {value: s.email_body, rows: 7, maxLength: 2000}), sb = h('textarea', {value: s.sms_body, rows: 3, maxLength: 2000});
    body.append(field('Email subject', subj), field('Email message', eb), field('Text message', sb, 'Keep {{review_link}} in the messages. Also available: {{first_name}}, {{company}}.'));
    return async () => { await api('marketing/reviews/settings', 'POST', {email_subject: subj.value, email_body: eb.value, sms_body: sb.value}); toast('Saved'); route(); };
  }, 'Save');
}
const SEASONAL = [
  ['Spring cleanout', 'Spring cleanout special from {{company}}', 'Hi {{first_name}},\n\nSpring is the perfect time to clear out the garage, basement or shed. Book a cleanout this month and we’ll haul it all away — reply to this email or call {{company_phone}}.\n\n{{company}}'],
  ['We miss you', 'It’s been a while, {{first_name}}', 'Hi {{first_name}},\n\nThanks again for choosing {{company}} before. If anything has piled up since, we’d be glad to help — reply here or call {{company_phone}} for a quick quote.\n\n{{company}}'],
  ['Moving season', 'Moving? We’ll take what you don’t', 'Hi {{first_name}},\n\nMoving soon? We remove furniture, appliances and everything you don’t want to pack. Call {{company_phone}} or reply to book.\n\n{{company}}'],
];
function campaignForm(c) {
  openDrawer(c ? 'Edit campaign' : 'New campaign', async body => {
    const name = h('input', {required: true, maxLength: 120, value: c?.name || ''}), channel = select([['email', 'Email'], ['sms', 'Text message']], c?.channel || 'email', 'Send by');
    const subject = h('input', {maxLength: 200, value: c?.subject || ''}), text = h('textarea', {rows: 8, maxLength: 10000, value: c?.body || ''});
    const a = c?.audience || {};
    const inactive = h('input', {type: 'number', min: '0', value: a.inactiveDays ?? '', placeholder: 'e.g. 365'}), within = h('input', {type: 'number', min: '0', value: a.activeWithinDays ?? '', placeholder: 'e.g. 90'});
    const minJobs = h('input', {type: 'number', min: '0', value: a.minJobs ?? ''}), minSpent = h('input', {type: 'number', min: '0', value: a.minSpentCents != null ? a.minSpentCents / 100 : ''}), source = h('input', {maxLength: 60, value: a.source || '', placeholder: 'e.g. Google'});
    const preview = h('div', {class: 'audience-preview'});
    const tpl = select(SEASONAL.map((x, i) => [String(i), x[0]]), null, 'Start from an idea…'); tpl.onchange = () => { const x = SEASONAL[Number(tpl.value)]; if (x) { subject.value = x[1]; text.value = x[2]; } };
    const subjWrap = field('Subject', subject); const sync = () => { subjWrap.hidden = channel.value === 'sms'; }; channel.onchange = () => { sync(); refresh(); }; sync();
    const aud = () => ({inactiveDays: inactive.value || null, activeWithinDays: within.value || null, minJobs: minJobs.value || null, minSpentCents: minSpent.value ? Math.round(Number(minSpent.value) * 100) : null, source: source.value.trim() || null});
    const refresh = async () => { preview.replaceChildren(h('span', {class: 'cell-sub', text: 'Checking…'})); try { const rows = await api('marketing/audience', 'POST', {...aud(), channel: channel.value}); const ok = rows.filter(r => r.eligible); const why = {}; for (const r of rows.filter(r => !r.eligible)) why[r.reason] = (why[r.reason] || 0) + 1;
      preview.replaceChildren(h('strong', {text: ok.length + ' of ' + rows.length + ' matching clients can receive it'}), ...Object.entries(why).map(([k, n]) => h('div', {class: 'cell-sub', text: n + ' skipped: ' + k}))); } catch (e) { preview.replaceChildren(h('span', {class: 'profit-neg', text: e.message})); } };
    for (const x of [inactive, within, minJobs, minSpent, source]) x.onchange = refresh;
    body.append(field('Name (only you see this)', name), field('Send by', channel), field('Idea', tpl), subjWrap, field('Message', text, 'Use {{first_name}} and {{company}}. Emails get an unsubscribe link added automatically; texts get “Reply STOP to opt out”.'),
      h('h4', {class: 'q-title', text: 'Who gets it'}), h('div', {class: 'row2'}, field('No job in the last … days', inactive), field('Had a job in the last … days', within)), h('div', {class: 'row2'}, field('At least … jobs', minJobs), field('Spent at least ($)', minSpent)), field('Lead source contains', source), preview,
      h('p', {class: 'cell-sub', text: 'Saving keeps it as a draft. You’ll review the recipients and confirm before anything is sent.'}));
    refresh();
    return async () => { const b = {name: name.value.trim(), channel: channel.value, subject: subject.value.trim(), body: text.value.trim(), audience: aud()}; const r = c ? (await api('marketing/campaigns/' + c.id, 'PATCH', b), {id: c.id}) : await api('marketing/campaigns', 'POST', b); toast('Draft saved'); setTimeout(() => campaignView(r.id)); };
  }, 'Save draft');
}
async function campaignView(id) {
  const c = await api('marketing/campaigns/' + id);
  openDrawer(c.name, body => {
    body.append(h('div', {class: 'campaign-preview'}, c.subject ? h('div', {class: 'cell-main', text: c.subject}) : null, h('p', {class: 'request-text', text: c.body})));
    if (c.status === 'draft') {
      const ok = c.audienceRows.filter(r => r.eligible), skip = c.audienceRows.filter(r => !r.eligible);
      body.append(h('h4', {class: 'q-title', text: ok.length + ' will receive it'}), h('ul', {class: 'list-plain compact recip'}, ...ok.slice(0, 200).map(r => h('li', {text: r.name + (r.email && c.channel === 'email' ? ' · ' + r.email : '')}))),
        skip.length ? h('details', null, h('summary', {text: skip.length + ' skipped'}), h('ul', {class: 'list-plain compact'}, ...skip.slice(0, 200).map(r => h('li', {text: r.name + ' — ' + r.reason})))) : '',
        h('div', {class: 'actions'}, btn('Edit', () => campaignForm(c), 'sm ghost', 'edit')));
      return async () => {
        if (!ok.length) throw new Error('Nobody in this audience can receive it');
        if (!confirm('Send “' + c.name + '” to ' + ok.length + ' client' + (ok.length === 1 ? '' : 's') + ' now?')) throw new Error('Not sent');
        await api('marketing/campaigns/' + c.id + '/send', 'POST', {confirmCount: ok.length}); toast('Sending to ' + ok.length + ' clients'); route();
      };
    }
    const n = s => c.recipients.filter(r => r.status === s).length;
    body.append(props([['Sent', when(c.sent_at)], ['Delivered', String(n('sent'))], ['Still going out', String(n('queued'))], ['Skipped', String(n('skipped'))], ['Failed', String(n('failed'))], ['Responded within 30 days', c.responded == null ? '—' : String(c.responded) + ' (sent a request or got a quote)']]));
    if (c.status === 'sending') body.append(btn('Stop sending', () => act(async () => { await api('marketing/campaigns/' + c.id + '/cancel', 'POST', {}); toast('Stopped'); window.JF.closeDrawer(); route(); }), 'sm danger'));
    return async () => {};
  }, c.status === 'draft' ? 'Send now' : 'Close');
}
window.JFMarketing = {clientCards};
