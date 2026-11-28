// Automations page (rules, approvals, history) and Tasks page. Uses window.JF helpers.
const {h, icon, api, toast, openDrawer, field, select, btn, card, pageHead, PAGES, route, emptyState, enc, qs, act} = window.JF;
const me = () => window.JF.me();
const when = v => v ? new Date(/Z$/.test(v) ? v : v.replace(' ', 'T') + 'Z').toLocaleString(undefined, {month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'}) : '';
const OPS = [['equals', 'is'], ['not_equals', 'is not'], ['gt', 'more than'], ['lt', 'less than'], ['is_true', 'is yes'], ['is_false', 'is no'], ['contains', 'contains']];
const NOVALUE = new Set(['is_true', 'is_false']);
const RUN = {scheduled: ['Scheduled', 'blue'], waiting_approval: ['Needs approval', 'amber'], running: ['Running', 'purple'], done: ['Done', 'green'], skipped: ['Skipped', 'gray'], failed: ['Failed', 'red']};
const ENTITY_LINK = {quote: 'quotes', job: 'jobs', invoice: 'invoices', request: 'requests', customer: 'clients', vehicle: 'fleet'};
// Money conditions are stored in cents but entered and shown in dollars.
const isCents = f => /_cents$/.test(f);
const fieldLabel = l => l.replace(' (cents)', ' ($)');
const OP_TEXT = Object.fromEntries(OPS);
// One plain-English sentence describing a workflow, e.g. "When a quote is sent, wait 3 days; if Quote status is sent: email the client and notify the team."
function sentence(r, data) {
  const t = data.triggers[r.trigger], fields = data.fields[t?.entity] || {};
  const cond = c => fieldLabel(fields[c.field] || c.field) + ' ' + OP_TEXT[c.op] + (NOVALUE.has(c.op) ? '' : ' ' + (isCents(c.field) ? '$' + (Number(c.value) / 100).toLocaleString() : c.value));
  const acts = r.actions.map(a => (data.actions[a.type] || a.type).replace(/^./, x => x.toLowerCase()));
  const list = acts.length > 1 ? acts.slice(0, -1).join(', ') + ' and ' + acts.at(-1) : acts[0] || 'do nothing';
  return 'When: ' + (t?.label || r.trigger).replace(/^[A-Z](?![A-Z])(?!uick)/, x => x.toLowerCase()) + (r.delay_minutes ? ', wait ' + delayText(r.delay_minutes).replace(' later', '') : '') + (r.business_hours ? ' (business hours)' : '') +
    (r.conditions.length ? '; if ' + r.conditions.map(cond).join(' and ') : '') + ' → ' + list + (r.require_approval ? ' (asks you first)' : '') + '.';
}
const delayText = m => !m ? 'right away' : m % 1440 === 0 ? (m / 1440) + ' day' + (m === 1440 ? '' : 's') + ' later' : m % 60 === 0 ? (m / 60) + ' hour' + (m === 60 ? '' : 's') + ' later' : m + ' minutes later';
const PLACEHOLDERS = '{{first_name}} {{customer_name}} {{company}} {{company_phone}} {{quote_number}} {{quote_total}} {{quote_link}} {{invoice_number}} {{invoice_balance}} {{invoice_link}} {{due_date}} {{job_title}} {{job_date}} {{job_time}} {{address}} {{crew_names}} {{payment_amount}} {{review_link}} {{vehicle_name}} {{summary_text}}';

PAGES.automations = async (root, id, params) => {
  const tab = params.get('tab') || 'workflows';
  const [data, waiting] = await Promise.all([api('automations'), api('automations/runs?status=waiting_approval')]);
  const tabs = h('div', {class: 'tabs', role: 'tablist'}, ...[['workflows', 'Workflows'], ['approvals', 'Needs approval', waiting.length], ['history', 'History']].map(([k, l, n]) =>
    h('a', {href: '#/automations?tab=' + k, class: tab === k ? 'active' : '', role: 'tab'}, h('span', {text: l}), n ? h('span', {class: 'count', text: String(n)}) : null)));
  root.append(pageHead('Automations', 'Let Jobfather handle the routine follow-ups. Every automation starts switched off.', btn('New automation', () => ruleForm(null, data), 'primary', 'plus')));
  const box = h('div', {class: 'card'}, tabs);
  root.append(box);
  if (tab === 'approvals') {
    box.append(waiting.length ? h('ul', {class: 'list-plain'}, ...waiting.map(r => h('li', null, h('div', null, h('div', {class: 'cell-main', text: r.rule_name}), h('div', {class: 'cell-sub'}, entityLink(r, data), h('span', {text: ' · ' + when(r.created_at)}))),
      h('div', {class: 'actions'}, btn('Skip', () => act(async () => { await api('automations/runs/' + r.id + '/skip', 'POST', {}); toast('Skipped'); route(); }), 'sm ghost'), btn('Approve', () => act(async () => { await api('automations/runs/' + r.id + '/approve', 'POST', {}); toast('Approved and run'); route(); }), 'sm primary')))))
      : emptyState('Nothing waiting', 'Automations that need your OK (like sending an invoice) wait here.'));
    return;
  }
  if (tab === 'history') {
    const runs = await api('automations/runs');
    box.append(runs.length ? h('ul', {class: 'list-plain run-list'}, ...runs.map(r => h('li', null,
      h('details', {class: 'grow'}, h('summary', null, h('span', {class: 'cell-main', text: r.rule_name + (r.test ? ' (test)' : '')}), h('span', {class: 'cell-sub'}, ' · ', entityLink(r, data), ' · ' + when(r.finished_at || r.run_at))),
        h('ul', {class: 'run-log'}, ...r.log.map(l => h('li', {text: when(l.at) + ' — ' + l.msg})), r.error ? h('li', {class: 'profit-neg', text: r.error}) : null, r.status === 'scheduled' ? h('li', {text: 'Runs ' + when(r.run_at)}) : null)),
      h('div', {class: 'actions'}, h('span', {class: 'badge b-' + RUN[r.status][1], text: RUN[r.status][0]}), r.status === 'failed' ? btn('Retry', () => act(async () => { await api('automations/runs/' + r.id + '/retry', 'POST', {}); toast('Retried'); route(); }), 'sm') : null,
        ['scheduled', 'failed'].includes(r.status) ? btn('Skip', () => act(async () => { await api('automations/runs/' + r.id + '/skip', 'POST', {}); route(); }), 'sm ghost') : null))))
      : emptyState('No runs yet', 'When an automation runs, each step it took is recorded here.'));
    return;
  }
  box.append(h('ul', {class: 'list-plain rule-list'}, ...data.rules.map(r => {
    const sw = h('input', {type: 'checkbox', class: 'switch', checked: !!r.enabled, 'aria-label': 'Turn ' + r.name + (r.enabled ? ' off' : ' on'), onchange: () => act(async () => { await api('automations/' + r.id, 'PATCH', {enabled: sw.checked}); toast(r.name + (sw.checked ? ' is on' : ' is off')); })});
    const tags = [r.test_mode ? ['Test mode', 'purple'] : null, r.require_approval ? ['Asks first', 'amber'] : null, r.failed ? [r.failed + ' failed', 'red'] : null].filter(Boolean);
    return h('li', null, h('label', {class: 'switch-wrap'}, sw),
      h('div', {class: 'grow'}, h('div', {class: 'cell-main', text: r.name}), r.description ? h('div', {class: 'cell-sub', text: r.description}) : null, h('div', {class: 'cell-sub rule-sentence', text: sentence(r, data)}),
        tags.length ? h('div', {class: 'tag-row'}, ...tags.map(([t, c]) => h('span', {class: 'badge b-' + c, text: t}))) : null),
      h('div', {class: 'actions'}, r.runs30 ? h('span', {class: 'cell-sub', text: r.runs30 + ' runs / 30 days'}) : null, btn('Edit', () => ruleForm(r, data), 'sm ghost')));
  })));
  root.append(h('div', {class: 'note', text: 'Texts to customers (appointment reminders, on-my-way, missed-call replies…) are set up under Settings → Phone → Automations and follow texting consent and quiet hours. Emails here go from your connected Gmail. Tip: turn on Test mode first — the History tab then shows exactly what would have been sent, without sending anything.'}));
};
function entityLink(r, data) {
  const ent = data.triggers[r.trigger]?.entity, base = ENTITY_LINK[ent];
  const label = (data.triggers[r.trigger]?.label || r.trigger);
  return base ? h('a', {href: '#/' + base + (ent === 'vehicle' ? '' : '/' + enc(r.entity_id)), text: label}) : h('span', {text: label});
}

/* ---------- Rule editor ---------- */
function condRow(fields, c, list) {
  const f = select(Object.entries(fields).map(([k, l]) => [k, fieldLabel(l)]), c?.field || Object.keys(fields)[0], 'Field'), op = select(OPS, c?.op || 'equals', 'Test');
  const v = h('input', {value: c?.value != null && c.value !== '' && isCents(c.field) ? String(Number(c.value) / 100) : c?.value ?? '', placeholder: 'Value'});
  const sync = () => { v.hidden = NOVALUE.has(op.value); }; op.onchange = sync; sync();
  const row = h('div', {class: 'cond-row'}, f, op, v, h('button', {class: 'icon-btn', type: 'button', 'aria-label': 'Remove condition', onclick: () => row.remove()}, icon('x')));
  row._get = () => ({field: f.value, op: op.value, value: NOVALUE.has(op.value) ? null : isCents(f.value) && v.value.trim() !== '' ? String(Math.round(Number(v.value) * 100)) : v.value.trim()});
  list.append(row);
}
const PARAMS = {
  notify: [['title', 'Message', 'input'], ['body', 'Details (optional)', 'textarea'], ['to', 'Who', [['', 'Whole team'], ['crew', 'Crew on the job']]]],
  create_task: [['title', 'Task', 'input'], ['due_hours', 'Due in (hours)', 'number'], ['assign', 'Assign to', [['', 'Nobody (team list)'], ['owner', 'Owner']]]],
  escalate: [['title', 'What to tell the owner', 'input']],
  send_email: [['subject', 'Subject', 'input'], ['body', 'Message', 'textarea']],
  email_owner: [['subject', 'Subject', 'input'], ['body', 'Message', 'textarea']],
  send_sms: [['body', 'Text message', 'textarea'], ['category', 'Type', [['transactional', 'Service message'], ['marketing', 'Marketing (needs consent)']]]],
  request_review: [['body', 'Text message', 'textarea']],
  send_invoice: [['email', 'Send by email', 'checkbox'], ['sms', 'Send by text', 'checkbox']],
  update_status: [['status', 'New status', [['completed', 'Job: completed'], ['in_progress', 'Job: in progress'], ['cancelled', 'Job: cancelled'], ['expired', 'Quote: expired'], ['declined', 'Quote: declined']]]],
  assign_employee: [['user_id', 'Employee', 'members']],
  create_job: [], create_invoice: [], sync_quickbooks: [],
};
function actionRow(data, members, fields, a, list) {
  const type = select(Object.entries(data.actions), a?.type || 'notify', 'Action');
  const params = h('div', {class: 'action-params'}), cond = h('div', {class: 'cond-list'});
  let getters = {};
  const draw = () => {
    params.replaceChildren(); getters = {};
    for (const [k, label, kind] of PARAMS[type.value] || []) {
      const v = a?.type === type.value ? a.params?.[k] : undefined;
      let c;
      if (kind === 'textarea') c = h('textarea', {value: v ?? '', rows: 4, maxLength: 1500});
      else if (kind === 'number') c = h('input', {type: 'number', min: '0', value: v ?? ''});
      else if (kind === 'checkbox') { c = h('input', {type: 'checkbox', checked: !!v}); params.append(h('label', {class: 'field check'}, c, h('span', {text: label}))); getters[k] = () => c.checked; continue; }
      else if (kind === 'members') c = select(members.map(m => [m.id, m.name]), v, 'Choose…');
      else if (Array.isArray(kind)) c = select(kind, v ?? kind[0][0], label);
      else c = h('input', {value: v ?? '', maxLength: 300});
      params.append(field(label, c)); getters[k] = () => kind === 'number' ? (c.value === '' ? undefined : Number(c.value)) : c.value;
    }
  };
  type.onchange = draw; draw();
  (a?.when || []).forEach(c => condRow(fields, c, cond));
  const row = h('div', {class: 'action-row'}, h('div', {class: 'action-top'}, type, h('button', {class: 'icon-btn', type: 'button', 'aria-label': 'Remove action', onclick: () => row.remove()}, icon('x'))), params,
    h('div', {class: 'cell-sub', text: 'Only if (optional):'}), cond, btn('Add “only if”', () => condRow(fields, null, cond), 'sm ghost', 'plus'));
  row._get = () => ({type: type.value, params: Object.fromEntries(Object.entries(getters).map(([k, g]) => [k, g()]).filter(([, v]) => v !== undefined && v !== '')), when: [...cond.children].map(r => r._get())});
  list.append(row);
}
function ruleForm(r, data) {
  openDrawer(r ? 'Edit automation' : 'New automation', async body => {
    const members = await api('team/members').catch(() => []);
    const name = h('input', {required: true, maxLength: 120, value: r?.name || ''});
    const trig = select(Object.entries(data.triggers).map(([k, t]) => [k, t.label]), r?.trigger || 'request.created', 'Trigger');
    const m = r?.delay_minutes || 0, unit = m && m % 1440 === 0 ? 1440 : m && m % 60 === 0 ? 60 : 1;
    const delay = h('input', {type: 'number', min: '0', value: m ? m / unit : 0}), unitSel = select([['1', 'minutes'], ['60', 'hours'], ['1440', 'days']], String(unit), 'Unit');
    const conds = h('div', {class: 'cond-list'}), acts = h('div', {class: 'action-list'});
    const fieldsFor = () => data.fields[data.triggers[trig.value].entity] || {};
    const redraw = keep => { conds.replaceChildren(); acts.replaceChildren(); (keep ? r?.conditions || [] : []).forEach(c => condRow(fieldsFor(), c, conds)); (keep && r?.actions?.length ? r.actions : [{type: 'notify', params: {}}]).forEach(a => actionRow(data, members, fieldsFor(), a, acts)); };
    trig.onchange = () => redraw(false); redraw(true);
    const bh = h('input', {type: 'checkbox', checked: !!r?.business_hours}), appr = h('input', {type: 'checkbox', checked: !!r?.require_approval}), tm = h('input', {type: 'checkbox', checked: r ? !!r.test_mode : true}), en = h('input', {type: 'checkbox', checked: !!r?.enabled});
    body.append(field('Name', name), field('When this happens', trig), h('div', {class: 'row2'}, field('Wait', delay), field(' ', unitSel)),
      h('h4', {class: 'q-title', text: 'Only if (all must be true)'}), conds, btn('Add condition', () => condRow(fieldsFor(), null, conds), 'sm ghost', 'plus'),
      h('h4', {class: 'q-title', text: 'Then do'}), acts, btn('Add action', () => actionRow(data, members, fieldsFor(), null, acts), 'sm', 'plus'),
      h('p', {class: 'cell-sub', text: 'You can use these in messages: ' + PLACEHOLDERS}),
      h('label', {class: 'field check'}, bh, h('span', {text: 'Only run during business hours (Settings → Phone → Business hours)'})),
      h('label', {class: 'field check'}, appr, h('span', {text: 'Ask me before running (shows under Needs approval)'})),
      h('label', {class: 'field check'}, tm, h('span', {text: 'Test mode — record what would happen, but don’t send or change anything'})),
      h('label', {class: 'field check'}, en, h('span', {text: 'On'})));
    return async () => {
      const b = {name: name.value.trim(), trigger: trig.value, delay_minutes: Math.round(Number(delay.value || 0) * Number(unitSel.value)), conditions: [...conds.children].map(x => x._get()), actions: [...acts.children].map(x => x._get()),
        business_hours: bh.checked, require_approval: appr.checked, test_mode: tm.checked, enabled: en.checked, description: r?.description || null};
      if (r) await api('automations/' + r.id, 'PATCH', b); else await api('automations', 'POST', b);
      toast('Automation saved'); route();
    };
  }, 'Save');
}

/* ---------- Tasks ---------- */
PAGES.tasks = async (root, id, params) => {
  const st = params.get('status') || 'open';
  const manager = !(me()?.role !== 'owner' && me()?.access === 'crew');
  const [tasks, members] = await Promise.all([api('tasks?' + qs({status: st})), manager ? api('team/members').catch(() => []) : []]);
  root.append(pageHead(manager ? 'Tasks' : 'My tasks', 'Follow-ups from automations and your own to-dos.', btn('New task', () => taskForm(members), 'primary', 'plus')));
  const tabs = h('div', {class: 'tabs'}, ...[['open', 'To do'], ['done', 'Done']].map(([k, l]) => h('a', {href: '#/tasks?status=' + k, class: st === k ? 'active' : '', text: l})));
  const now = new Date().toISOString();
  const list = tasks.length ? h('ul', {class: 'list-plain task-list'}, ...tasks.map(t => {
    const box = h('input', {type: 'checkbox', checked: t.status === 'done', 'aria-label': 'Mark done', onchange: () => act(async () => { await api('tasks/' + t.id, 'PATCH', {status: box.checked ? 'done' : 'open'}); toast(box.checked ? 'Done' : 'Reopened'); route(); })});
    const late = t.status === 'open' && t.due_at && t.due_at < now;
    return h('li', {class: t.priority ? 'urgent' : ''}, box, h('div', {class: 'grow'}, t.link ? h('a', {href: t.link, class: 'cell-main', text: t.title}) : h('div', {class: 'cell-main', text: t.title}),
      h('div', {class: 'cell-sub', text: [t.assigned_name ? 'For ' + t.assigned_name : null, t.due_at ? (late ? 'Overdue — was due ' : 'Due ') + when(t.due_at) : null, t.rule_name ? 'From “' + t.rule_name + '”' : null].filter(Boolean).join(' · ')}), t.body ? h('div', {class: 'cell-sub', text: t.body}) : null),
      t.status === 'open' && manager ? btn('Dismiss', () => act(async () => { await api('tasks/' + t.id, 'PATCH', {status: 'dismissed'}); route(); }), 'sm ghost') : null);
  })) : emptyState(st === 'open' ? 'Nothing to do' : 'No finished tasks', st === 'open' ? 'Follow-ups created by automations land here, and you can add your own.' : '');
  root.append(h('div', {class: 'card'}, tabs, list));
};
function taskForm(members) {
  openDrawer('New task', body => {
    const title = h('input', {required: true, maxLength: 300}), due = h('input', {type: 'datetime-local'}), who = members.length ? select(members.map(m => [m.id, m.name]), null, 'Anyone') : null;
    body.append(field('Task', title), field('Due (optional)', due), who ? field('Assign to', who) : '');
    return async () => { await api('tasks', 'POST', {title: title.value.trim(), due_at: due.value ? new Date(due.value).toISOString() : null, assigned_to: who?.value || null}); toast('Task added'); route(); };
  }, 'Add task');
}
