// Job checklists (forms) and photos, plus the checklist builder in Settings. Uses window.JF helpers.
const {h, icon, api, toast, openDrawer, closeDrawer, field, select, btn, card, props, SETTINGS, route, emptyState, enc, act} = window.JF;
const me = () => window.JF.me();
const isManager = () => { const u = me(); return u?.role === 'owner' || u?.access !== 'crew'; };
const TYPES = [['checkbox', 'Checkbox (done / not done)'], ['yesno', 'Yes / No'], ['text', 'Text answer'], ['number', 'Number'], ['select', 'Pick one from a list'], ['photo', 'Photo required']];
const KINDS = {before: 'Before', after: 'After', other: 'Other'};
const fmtWhen = v => v ? new Date(/Z$/.test(v) ? v : v.replace(' ', 'T') + 'Z').toLocaleString(undefined, {month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'}) : '';

/* ---------- Photo resizing (in the browser, before upload) ---------- */
async function shrink(file, max = 1600, quality = 0.78) {
  const bmp = await createImageBitmap(file, {imageOrientation: 'from-image'}).catch(() => null);
  if (!bmp) throw new Error('That file isn’t a photo this browser can read');
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  let blob = await new Promise(r => c.toBlob(r, 'image/jpeg', quality));
  if (blob.size > 900 * 1024 && max > 1000) return shrink(file, 1200, 0.65);
  const data = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.onerror = rej; fr.readAsDataURL(blob); });
  return {data, width: c.width, height: c.height};
}
function pickPhotos(jobId, kind, after) {
  const input = h('input', {type: 'file', accept: 'image/*', multiple: true, hidden: true});
  input.onchange = () => act(async () => {
    const files = [...input.files]; input.remove(); if (!files.length) return;
    let n = 0;
    for (const f of files) { toast('Uploading photo ' + (++n) + ' of ' + files.length + '…'); const p = await shrink(f); await api('jobs/' + enc(jobId) + '/photos', 'POST', {kind, ...p}); }
    toast(files.length === 1 ? 'Photo added' : files.length + ' photos added'); after ? after() : route();
  });
  document.body.append(input); input.click();
}

/* ---------- Job page cards ---------- */
export async function jobCards(j, main, side) {
  const [forms, photos] = await Promise.all([api('jobs/' + enc(j.id) + '/forms'), api('jobs/' + enc(j.id) + '/photos')]);
  const closed = ['completed', 'cancelled'].includes(j.status);
  // Checklists
  const list = forms.length ? h('ul', {class: 'list-plain'}, ...forms.map(f => {
    const req = f.fields.filter(x => x.required), done = req.filter(x => f.answers[x.id] != null && f.answers[x.id] !== false && f.answers[x.id] !== '').length;
    return h('li', null, h('div', null, h('div', {class: 'cell-main', text: f.name + (f.required ? ' (required)' : '')}), h('div', {class: 'cell-sub', text: f.status === 'completed' ? 'Finished by ' + (f.completed_by_name || '—') + ' · ' + fmtWhen(f.completed_at) : done + ' of ' + req.length + ' required answered'})),
      h('div', {class: 'actions'}, f.status === 'completed' ? h('span', {class: 'badge b-green', text: 'Done'}) : null, btn(f.status === 'completed' ? 'View' : 'Fill in', () => fillForm(f, j, photos), 'sm' + (f.status === 'completed' ? ' ghost' : ' primary'))));
  })) : h('div', {class: 'card-body'}, h('p', {class: 'cell-sub', text: isManager() ? 'No checklist on this job. Create one in Settings → Checklists, or add one here.' : 'No checklist on this job.'}));
  const add = !closed ? btn('Add checklist', () => addForm(j, forms), 'sm', 'plus') : null;
  main.append(card('Checklists', list, add));
  // Photos
  const groups = Object.keys(KINDS).map(k => [k, photos.filter(p => p.kind === k)]).filter(([, ps]) => ps.length);
  const gallery = photos.length ? h('div', {class: 'card-body photo-groups'}, ...groups.map(([k, ps]) => h('div', null, h('div', {class: 'cell-sub photo-kind', text: KINDS[k] + ' · ' + ps.length}),
    h('div', {class: 'photo-grid'}, ...ps.map(p => h('figure', {class: 'photo'}, h('a', {href: '/api/photos/' + p.id, target: '_blank', rel: 'noopener'}, h('img', {src: '/api/photos/' + p.id, loading: 'lazy', alt: p.caption || KINDS[k] + ' photo', width: 160, height: 120})),
      h('figcaption', {class: 'cell-sub', text: (p.caption ? p.caption + ' · ' : '') + (p.uploaded_by_name || '') + ' · ' + fmtWhen(p.created_at)}),
      isManager() || p.uploaded_by === me()?.id ? h('button', {class: 'photo-del', type: 'button', 'aria-label': 'Delete photo', title: 'Delete photo', onclick: () => act(async () => { if (!confirm('Delete this photo?')) return; await api('photos/' + p.id + '/delete', 'POST', {}); toast('Photo deleted'); route(); })}, icon('x')) : null))))))
    : h('div', {class: 'card-body'}, h('p', {class: 'cell-sub', text: 'Take before and after photos — they protect you if a client questions the job, and show off your work.'}));
  main.append(card('Photos', gallery, btn('Before', () => pickPhotos(j.id, 'before'), 'sm', 'plus'), btn('After', () => pickPhotos(j.id, 'after'), 'sm', 'plus')));
}
function addForm(j, existing) {
  openDrawer('Add a checklist', async body => {
    const all = (await api('forms/templates')).filter(t => t.active && !existing.some(f => f.template_id === t.id));
    if (!all.length) { body.append(h('p', {class: 'muted', text: isManager() ? 'All your checklists are already on this job. Create more in Settings → Checklists.' : 'No other checklists available.'})); return async () => {}; }
    const sel = select(all.map(t => [t.id, t.name]), all[0].id, 'Checklist');
    body.append(field('Checklist', sel));
    return async () => { await api('jobs/' + enc(j.id) + '/forms', 'POST', {templateId: sel.value}); toast('Checklist added'); route(); };
  }, 'Add');
}
function fillForm(f, j, photos) {
  const locked = f.status === 'completed' && !isManager();
  openDrawer(f.name, body => {
    const inputs = {};
    for (const q of f.fields) {
      const v = f.answers[q.id];
      let c;
      if (q.type === 'checkbox') { c = h('input', {type: 'checkbox', checked: v === true}); inputs[q.id] = () => c.checked || null; body.append(h('label', {class: 'field check form-q'}, c, h('span', {text: q.label + (q.required ? ' *' : '')}))); if (q.help) body.append(h('div', {class: 'hint', text: q.help})); continue; }
      if (q.type === 'yesno') {
        const name = 'q' + q.id + Math.random().toString(36).slice(2);
        const yes = h('input', {type: 'radio', name, value: 'yes', checked: v === 'yes'}), no = h('input', {type: 'radio', name, value: 'no', checked: v === 'no'});
        c = h('div', {class: 'yesno'}, h('label', null, yes, h('span', {text: 'Yes'})), h('label', null, no, h('span', {text: 'No'})));
        inputs[q.id] = () => yes.checked ? 'yes' : no.checked ? 'no' : null;
      } else if (q.type === 'select') { c = select(q.options.map(o => [o, o]), v, 'Choose…'); inputs[q.id] = () => c.value || null; }
      else if (q.type === 'number') { c = h('input', {type: 'number', step: 'any', inputmode: 'decimal', value: v ?? ''}); inputs[q.id] = () => c.value === '' ? null : Number(c.value); }
      else if (q.type === 'text') { c = h('textarea', {maxLength: 2000, value: v || ''}); inputs[q.id] = () => c.value.trim() || null; }
      else if (q.type === 'photo') {
        const kind = /after/i.test(q.label) ? 'after' : /before/i.test(q.label) ? 'before' : 'other';
        const have = photos.filter(p => kind === 'other' || p.kind === kind).length;
        c = h('div', {class: 'photo-q'}, h('span', {class: 'badge ' + (have || v ? 'b-green' : 'b-gray'), text: have || v ? (have || 1) + ' photo' + (have === 1 ? '' : 's') + ' added' : 'No photo yet'}), locked ? null : btn('Take / add photo', () => pickPhotos(j.id, kind, () => { closeDrawer(); route(); }), 'sm'));
        inputs[q.id] = () => undefined;
      }
      if (locked && c.querySelectorAll) for (const x of [c, ...c.querySelectorAll('input,select,textarea')]) x.disabled = true;
      body.append(field(q.label + (q.required ? ' *' : ''), c, q.help));
    }
    const answers = () => Object.fromEntries(Object.entries(inputs).map(([k, fn]) => [k, fn()]).filter(([, v]) => v !== undefined));
    if (!locked && f.status !== 'completed') body.append(h('div', null, btn('Save progress', () => act(async () => { await api('job-forms/' + f.id, 'PATCH', {answers: answers()}); toast('Saved'); closeDrawer(); route(); }), 'sm')));
    if (f.status === 'completed' && isManager()) body.append(h('div', null, btn('Reopen checklist', () => act(async () => { await api('job-forms/' + f.id, 'PATCH', {reopen: true}); toast('Reopened'); closeDrawer(); route(); }), 'sm ghost')));
    body.append(h('p', {class: 'cell-sub', text: '* required before this checklist can be finished.'}));
    if (locked) return async () => {};
    return async () => { await api('job-forms/' + f.id, 'PATCH', {answers: answers(), complete: f.status !== 'completed'}); toast(f.status === 'completed' ? 'Saved' : 'Checklist finished'); route(); };
  }, locked ? 'Close' : f.status === 'completed' ? 'Save changes' : 'Finish checklist');
}

/* ---------- Settings → Checklists ---------- */
SETTINGS.forms = async root => {
  const [templates, usage] = await Promise.all([api('forms/templates'), api('storage').catch(() => null)]);
  const list = templates.length ? h('ul', {class: 'list-plain'}, ...templates.map(t => h('li', null,
    h('div', null, h('div', {class: 'cell-main', text: t.name + (t.active ? '' : ' (off)')}), h('div', {class: 'cell-sub', text: t.fields.length + ' questions' + (t.auto_attach ? ' · added to every job' : '') + (t.required ? ' · required to complete a job' : '')})),
    btn('Edit', () => templateForm(t), 'sm ghost'))))
    : emptyState('No checklists yet', 'Checklists keep every job consistent: walkthrough, hazards, before/after photos, clean-up and sign-off.', btn('Add our junk-removal checklist', () => act(async () => { await api('forms/templates/starter', 'POST', {}); toast('Checklist added — edit it to fit how you work'); route(); }), 'primary'));
  root.append(card('Job checklists', list, btn('New checklist', () => templateForm(null), 'sm', 'plus')));
  if (usage) {
    const mb = b => (b / 1048576).toFixed(1) + ' MB';
    const c = card('Photo storage', h('div', {class: 'card-body'}, props([['Photos', String(usage.photos)], [usage.r2 ? 'Stored in Cloudflare R2' : 'Stored in the database', mb(usage.r2 ? usage.photoBytesInR2 : usage.photoBytesInDatabase) + (usage.r2 ? '' : ' of about 500 MB free')]]),
      usage.r2 ? null : h('p', {class: 'cell-sub', text: 'Photos are shrunk on the phone (about 250 KB each) and kept in the free database — room for roughly 2,000. For more, an owner can turn on Cloudflare R2 (10 GB free) and photos will be stored there automatically.'})));
    c.style.marginTop = '18px'; root.append(c);
  }
};
function templateForm(t) {
  openDrawer(t ? 'Edit checklist' : 'New checklist', body => {
    const name = h('input', {required: true, maxLength: 100, value: t?.name || '', placeholder: 'e.g. Arrival walkthrough'});
    const desc = h('input', {maxLength: 500, value: t?.description || ''});
    const auto = h('input', {type: 'checkbox', checked: t ? !!t.auto_attach : true}), req = h('input', {type: 'checkbox', checked: !!t?.required}), on = h('input', {type: 'checkbox', checked: t ? !!t.active : true});
    const rows = h('div', {class: 'q-rows'});
    const addRow = q => {
      const label = h('input', {value: q?.label || '', maxLength: 200, placeholder: 'Question'}), type = select(TYPES, q?.type || 'checkbox', 'Type'), r = h('input', {type: 'checkbox', checked: !!q?.required});
      const opts = h('input', {value: (q?.options || []).join(', '), placeholder: 'Choices, separated by commas', hidden: (q?.type || 'checkbox') !== 'select'});
      type.onchange = () => { opts.hidden = type.value !== 'select'; };
      const row = h('div', {class: 'q-row'}, label, type, h('label', {class: 'check'}, r, h('span', {text: 'Required'})), h('button', {class: 'icon-btn', type: 'button', 'aria-label': 'Remove question', onclick: () => row.remove()}, icon('x')), opts);
      row._get = () => ({id: q?.id, label: label.value.trim(), type: type.value, required: r.checked, options: opts.value.split(',').map(s => s.trim()).filter(Boolean), help: q?.help});
      rows.append(row);
    };
    (t?.fields || [{type: 'checkbox'}]).forEach(addRow);
    body.append(field('Name', name), field('Description (optional)', desc), h('h4', {class: 'q-title', text: 'Questions'}), rows, btn('Add question', () => addRow(null), 'sm', 'plus'),
      h('label', {class: 'field check'}, auto, h('span', {text: 'Add to every new job automatically'})),
      h('label', {class: 'field check'}, req, h('span', {text: 'Must be finished before a job can be marked complete'})),
      h('label', {class: 'field check'}, on, h('span', {text: 'Active'})),
      h('p', {class: 'cell-sub', text: 'Changes apply to jobs from now on; checklists already filled in keep their questions.'}));
    return async () => {
      const b = {name: name.value.trim(), description: desc.value.trim(), autoAttach: auto.checked, required: req.checked, active: on.checked, fields: [...rows.children].map(r => r._get()).filter(q => q.label)};
      if (t) await api('forms/templates/' + t.id, 'PATCH', b); else await api('forms/templates', 'POST', b);
      toast('Checklist saved'); route();
    };
  }, 'Save checklist');
}
window.JFForms = {jobCards};
