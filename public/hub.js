// Customer Hub: live total while the client ticks optional add-ons. The server recalculates on approval.
document.addEventListener('DOMContentLoaded', () => {
  const total = document.getElementById('hub-total');
  const boxes = [...document.querySelectorAll('input[name="item"][data-amount]')];
  if (!total || !boxes.length) return;
  const fmt = c => '$' + (c / 100).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const update = () => {
    const sum = Number(total.dataset.base) + boxes.filter(b => b.checked).reduce((n, b) => n + Number(b.dataset.amount), 0);
    total.textContent = fmt(sum);
    for (const b of boxes) b.closest('tr')?.classList.toggle('off', !b.checked);
  };
  boxes.forEach(b => b.addEventListener('change', update)); update();
  // Prevent double submits on slow connections.
  for (const f of document.querySelectorAll('form')) f.addEventListener('submit', () => setTimeout(() => f.querySelectorAll('button[type=submit]').forEach(x => { x.disabled = true; }), 0));
});
