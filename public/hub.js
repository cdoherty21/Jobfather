// Customer Hub: live total while the client ticks optional add-ons. The server recalculates on approval.
document.addEventListener('DOMContentLoaded', () => {
  setupTips();
  const total = document.getElementById('hub-total');
  const boxes = [...document.querySelectorAll('input[name="item"][data-amount]')];
  if (!total || !boxes.length) return;
  const fmt = c => '$' + (c / 100).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const update = () => {
    const on = boxes.filter(b => b.checked);
    const sub = Number(total.dataset.base) + on.reduce((n, b) => n + Number(b.dataset.amount), 0);
    const taxable = Number(total.dataset.taxbase || 0) + on.filter(b => b.dataset.taxable === '1').reduce((n, b) => n + Number(b.dataset.amount), 0);
    const tax = Math.round(taxable * Number(total.dataset.rate || 0) / 10000);
    const subEl = document.getElementById('hub-sub'), taxEl = document.getElementById('hub-tax');
    if (subEl) subEl.textContent = fmt(sub);
    if (taxEl) taxEl.textContent = fmt(tax);
    total.textContent = fmt(sub + tax);
    for (const b of boxes) b.closest('tr')?.classList.toggle('off', !b.checked);
  };
  boxes.forEach(b => b.addEventListener('change', update)); update();
  // Prevent double submits on slow connections.
  for (const f of document.querySelectorAll('form')) f.addEventListener('submit', () => setTimeout(() => f.querySelectorAll('button[type=submit]').forEach(x => { x.disabled = true; }), 0));
});

// Invoice payment: the button shows the amount including the chosen tip.
function setupTips() {
  const form = document.getElementById('pay-form'); if (!form) return;
  const balance = Number(form.dataset.balance), btn = document.getElementById('pay-btn'), custom = form.querySelector('.tip-custom');
  const fmt = c => '$' + (c / 100).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const update = () => {
    const v = form.querySelector('input[name="tip"]:checked')?.value || '0';
    if (custom) custom.hidden = v !== 'custom';
    const tip = v === 'custom' ? Math.max(0, Math.round(Number(custom.value || 0) * 100)) : Math.round(balance * Number(v) / 100);
    btn.textContent = 'Pay ' + fmt(balance + tip) + ' by card' + (tip ? ' (incl. ' + fmt(tip) + ' tip)' : '');
  };
  form.addEventListener('change', update); custom?.addEventListener('input', update); update();
}
