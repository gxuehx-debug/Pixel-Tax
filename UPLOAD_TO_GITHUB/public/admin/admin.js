async function loadAll() {
  const [cafesRes, settingsRes, psyRes] = await Promise.all([
    fetch('/api/cafes'),
    fetch('/api/settings'),
    fetch('/api/psychologist')
  ]);
  const cafes = await cafesRes.json();
  const settings = await settingsRes.json();
  const psyList = await psyRes.json();

  document.getElementById('tg-target').value = settings.telegramTarget || '';
  renderPsyToggle(settings.psychologistOnline !== false);

  const select = document.getElementById('menu-cafe-select');
  select.innerHTML = cafes.map((c) => `<option value="${c.id}">${c.image} ${c.name}</option>`).join('');

  const listEl = document.getElementById('admin-cafes-list');
  listEl.innerHTML =
    cafes.length === 0
      ? '<div style="color:#9a9aa8; font-size:13px;">Hozircha kafe qo‘shilmagan. Yuqoridan birinchi kafeni qo‘shing!</div>'
      : cafes
          .map(
            (c) => `
    <div style="border:1px solid rgba(255,255,255,0.08); border-radius:14px; padding:12px; margin-bottom:12px;">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
        <strong>${c.image} ${c.name} <span style="color:#9a9aa8; font-size:12px;">(${c.address})</span></strong>
        <button class="btn-del" onclick="deleteCafe('${c.id}')">O‘chirish</button>
      </div>
      <div>
        ${c.menu
          .map(
            (m) => `
          <div class="item-row">
            <span>${m.emoji} ${typeof m.name === 'object' ? m.name.uz : m.name} — <strong style="color:#fce000;">${Number(m.price).toLocaleString('ru-RU')} so‘m</strong></span>
            <button class="btn-del" onclick="deleteDish('${c.id}', '${m.id}')">✕</button>
          </div>
        `
          )
          .join('')}
      </div>
    </div>
  `
          )
          .join('');

  const psyEl = document.getElementById('admin-psy-list');
  psyEl.innerHTML =
    psyList.length === 0
      ? '<div style="color:#9a9aa8; font-size:13px;">Hozircha arizalar yo‘q</div>'
      : psyList
          .map(
            (p) => `
        <div class="item-row">
          <div>
            <strong>${p.firstName} ${p.lastName}</strong> (${p.gender === 'male' ? 'Erkak' : 'Ayol'}) • 📞 ${p.phone}
            ${p.note ? `<div style="font-size:12px; color:#9a9aa8;">${p.note}</div>` : ''}
          </div>
          <span style="font-size:11px; color:${p.telegramSent ? '#22c55e' : '#fce000'};">
            ${p.telegramSent ? 'Bot yubordi ✓' : 'Link tayyor'}
          </span>
        </div>
      `
          )
          .join('');
}

window.deleteCafe = async (id) => {
  await fetch(`/api/cafes/${id}`, { method: 'DELETE' });
  loadAll();
};

window.deleteDish = async (cafeId, itemId) => {
  await fetch(`/api/cafes/${cafeId}/menu/${itemId}`, { method: 'DELETE' });
  loadAll();
};

document.getElementById('btn-add-cafe').onclick = async () => {
  const name = document.getElementById('cafe-name').value.trim();
  if (!name) return alert('Kafe nomini kiriting!');
  await fetch('/api/cafes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name,
      cuisine: document.getElementById('cafe-cuisine').value.trim(),
      deliveryTime: document.getElementById('cafe-time').value.trim(),
      address: document.getElementById('cafe-addr').value.trim(),
      image: document.getElementById('cafe-emoji').value.trim() || '🍽️'
    })
  });
  document.getElementById('cafe-name').value = '';
  loadAll();
};

document.getElementById('btn-add-dish').onclick = async () => {
  const cafeId = document.getElementById('menu-cafe-select').value;
  const name = document.getElementById('dish-name').value.trim();
  const price = document.getElementById('dish-price').value.trim();
  if (!cafeId || !name || !price) return alert('Kafe, taom nomi va narxini kiriting!');
  await fetch(`/api/cafes/${cafeId}/menu`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name,
      description: document.getElementById('dish-desc').value.trim(),
      price: Number(price),
      emoji: document.getElementById('dish-emoji').value.trim() || '🍲'
    })
  });
  document.getElementById('dish-name').value = '';
  document.getElementById('dish-price').value = '';
  loadAll();
};

let currentPsyOnline = true;
function renderPsyToggle(online) {
  currentPsyOnline = online;
  const lbl = document.getElementById('psy-online-label');
  const btn = document.getElementById('btn-toggle-psy-online');
  if (!lbl || !btn) return;
  lbl.textContent = online ? 'Onlayn (Ishlayapti)' : 'Oflayn (Ishlamayapti)';
  lbl.style.color = online ? '#22c55e' : '#f87171';
  btn.textContent = online ? 'O‘chirish (Oflayn)' : 'Yoqish (Onlayn)';
  btn.style.background = online ? 'rgba(239,68,68,0.2)' : '#22c55e';
  btn.style.color = online ? '#fca5a5' : '#052e16';
}

document.getElementById('btn-toggle-psy-online').onclick = async () => {
  const next = !currentPsyOnline;
  await fetch('/api/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ psychologistOnline: next })
  });
  renderPsyToggle(next);
};

document.getElementById('btn-save-tg').onclick = async () => {
  const telegramTarget = document.getElementById('tg-target').value.trim();
  const telegramBotToken = document.getElementById('tg-token').value.trim();
  await fetch('/api/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ telegramTarget, telegramBotToken })
  });
  document.getElementById('tg-status').textContent = 'Sozlamalar saqlandi ✓';
  loadAll();
};

async function initAdminAuth() {
  const overlay = document.getElementById('admin-lock-overlay');
  if (sessionStorage.getItem('pixel_admin_unlocked') === '1') {
    overlay.style.display = 'none';
    loadAll();
    return;
  }

  const res = await fetch('/api/admin/auth-status');
  const { hasPassword } = await res.json();
  const desc = document.getElementById('lock-desc');
  const btn = document.getElementById('btn-lock-submit');
  const errEl = document.getElementById('lock-err');

  if (!hasPassword) {
    desc.textContent = 'Birinchi marta kiryapsiz. O‘zingiz uchun admin parolini o‘rnating (kamida 4 ta belgi) — u saqlanib qoladi:';
    btn.textContent = 'Parolni saqlash va kirish';
  } else {
    desc.textContent = 'Admin panelni ochish uchun parolingizni kiriting:';
    btn.textContent = 'Kirish';
  }

  btn.onclick = async () => {
    const password = document.getElementById('lock-input').value;
    errEl.style.display = 'none';
    const endpoint = hasPassword ? '/api/admin/login' : '/api/admin/set-password';
    const r = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password })
    });
    const body = await r.json();
    if (!r.ok) {
      errEl.textContent = body.error || 'Xatolik!';
      errEl.style.display = 'block';
      return;
    }
    sessionStorage.setItem('pixel_admin_unlocked', '1');
    overlay.style.display = 'none';
    loadAll();
  };
}

initAdminAuth();
