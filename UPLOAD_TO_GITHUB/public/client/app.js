import { t, getLang, setLang, pickLocalized } from '/shared/i18n.js';
import { attachPhoneMask } from '/shared/phone.js';
import {
  DEFAULT_CENTER,
  createDarkMap,
  markerPinHtml,
  userPulseHtml,
  fetchRoute,
  reverseGeocode,
  searchAddress
} from '/shared/map.js';

function carSvg(bodyColor = '#FCE000', accentColor = '#CA8A04', isVan = false) {
  if (isVan) {
    return `<svg width="52" height="26" viewBox="0 0 64 32" fill="none">
      <ellipse cx="32" cy="28" rx="26" ry="3" fill="rgba(0,0,0,0.45)"/>
      <path d="M8 14c0-3 2-6 6-7h26c4 0 8 2 11 6l5 4c2 1 3 3 3 5v3a2 2 0 01-2 2H9a2 2 0 01-2-2v-11z" fill="${bodyColor}"/>
      <path d="M15 9h14v7H12l3-7zm17 0h9l6 7H32V9z" fill="#181822" opacity="0.85"/>
      <rect x="54" y="18" width="4" height="3" rx="1" fill="#FEF08A"/>
      <circle cx="17" cy="25" r="4.5" fill="#111116" stroke="#9ca3af" stroke-width="1.6"/>
      <circle cx="47" cy="25" r="4.5" fill="#111116" stroke="#9ca3af" stroke-width="1.6"/>
    </svg>`;
  }
  return `<svg width="52" height="26" viewBox="0 0 64 32" fill="none">
    <ellipse cx="32" cy="28" rx="26" ry="3" fill="rgba(0,0,0,0.45)"/>
    <path d="M7 18l5-8c1.5-2 4-3 7-3h18c3.5 0 6 1.5 8 4l5 5 5 1.5c2 .6 3 2 3 4v3.5a2 2 0 01-2 2H8a2 2 0 01-2-2v-3c0-1.5.4-2.8 1-4z" fill="${bodyColor}"/>
    <path d="M15 16l4-6.5h17l5.5 6.5H15z" fill="#181822" opacity="0.88"/>
    <path d="M7 19h49v2H7z" fill="${accentColor}" opacity="0.35"/>
    <rect x="53" y="18" width="4.5" height="2.6" rx="1.2" fill="#FEF08A"/>
    <circle cx="17" cy="25" r="4.5" fill="#111116" stroke="#9ca3af" stroke-width="1.6"/>
    <circle cx="47" cy="25" r="4.5" fill="#111116" stroke="#9ca3af" stroke-width="1.6"/>
  </svg>`;
}

const TARIFFS = [
  { id: 'econom', key: 'tariffEconom', icon: carSvg('#FCE000', '#CA8A04'), base: 5000, perKm: 1800, eta: '3' },
  { id: 'comfort', key: 'tariffComfort', icon: carSvg('#F4F4F5', '#A1A1AA'), base: 7000, perKm: 2400, eta: '4' },
  { id: 'business', key: 'tariffBusiness', icon: carSvg('#3F3F46', '#18181B'), base: 12000, perKm: 3500, eta: '6' },
  { id: 'xl', key: 'tariffXL', icon: carSvg('#E4E4E7', '#71717A', true), base: 10000, perKm: 3000, eta: '7' }
];

let currentUser = JSON.parse(localStorage.getItem('pixel_client_user') || 'null');

let currentLang = getLang();
let activeTab = 'taxi';
let ws = null;

// Taxi state
let taxiMap = null;
let pickMode = null; // null | 'pickup' | 'dropoff' (only picks when user taps Pick on Map button!)
let pickupPoint = { lat: DEFAULT_CENTER[0], lng: DEFAULT_CENTER[1], label: 'Amir Temur maydoni' };
let dropoffPoint = null;
let routeInfo = { distanceKm: 0, durationMin: 0, coords: [] };
let selectedTariff = 'econom';
let pickupMarker = null;
let dropoffMarker = null;
let driverMarker = null;
let userPulseMarker = null;
let nearbyCarMarkers = [];
let nearbyCarsTimer = null;
let routeLine = null;
let activeTaxiOrder = null;

// Food state
let cafes = [];
let selectedCafe = null;
let cart = {}; // { itemId: qty }
let foodView = 'list'; // 'list' | 'menu' | 'tracking'
let activeFoodOrder = null;
let foodMap = null;
let courierTimer = null;

// Psychologist state
let psyGender = '';
let psyResult = null;
let psychologistOnline = true;

function formatPrice(num) {
  return Number(num || 0).toLocaleString('ru-RU') + ' ' + t('sum', currentLang);
}

// ==================== WEBSOCKET ====================
function connectWS() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${proto}//${location.host}`);
  ws.onopen = () => {
    ws.send(JSON.stringify({ type: 'register', role: 'client' }));
  };
  ws.onmessage = (event) => {
    try {
      const msg = JSON.parse(event.data);
      if (msg.type === 'order_updated') {
        const updated = msg.payload;
        if (activeTaxiOrder && updated.id === activeTaxiOrder.id) {
          activeTaxiOrder = updated;
          renderActiveTaxiView();
          if (updated.driver && updated.driver.lat && updated.driver.lng) {
            updateDriverMarker(updated.driver.lat, updated.driver.lng);
          }
        }
        if (activeFoodOrder && updated.id === activeFoodOrder.id) {
          activeFoodOrder = updated;
          if (foodView === 'tracking') renderFoodTracking();
        }
        if (activeTab === 'orders') renderOrdersScreen();
      } else if (msg.type === 'online_drivers') {
        renderOnlineDriversOnMap(msg.payload || []);
      } else if (msg.type === 'psychologist_status') {
        psychologistOnline = Boolean(msg.payload?.online);
        if (activeTab === 'psy') renderPsyScreen();
      } else if (msg.type === 'driver_location') {
        if (activeTaxiOrder && msg.payload.orderId === activeTaxiOrder.id) {
          updateDriverMarker(msg.payload.lat, msg.payload.lng);
        }
        if (activeFoodOrder && msg.payload.orderId === activeFoodOrder.id) {
          updateFoodCourierMarker(msg.payload.lat, msg.payload.lng);
        }
      } else if (msg.type === 'cafes_updated') {
        cafes = msg.payload;
        if (activeTab === 'food' && foodView === 'list') renderFoodScreen();
      }
    } catch (e) {
      // ignore
    }
  };
  ws.onclose = () => {
    setTimeout(connectWS, 2500);
  };
}

// ==================== LANGUAGE & NAVIGATION ====================
function applyLanguage() {
  document.documentElement.lang = currentLang;
  document.getElementById('app-title').textContent = t('appName', currentLang);
  document.getElementById('nav-label-taxi').textContent = t('navTaxi', currentLang);
  document.getElementById('nav-label-food').textContent = t('navFood', currentLang);
  document.getElementById('nav-label-psy').textContent = t('navPsychologist', currentLang);
  document.getElementById('nav-label-orders').textContent = t('navOrders', currentLang);

  document.querySelectorAll('.lang-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.lang === currentLang);
  });

  renderTaxiTexts();
  if (activeTab === 'food') renderFoodScreen();
  if (activeTab === 'psy') renderPsyScreen();
  if (activeTab === 'orders') renderOrdersScreen();
}

function switchTab(tab) {
  activeTab = tab;
  document.querySelectorAll('.tab-screen').forEach((el) => el.classList.remove('active'));
  document.getElementById(`screen-${tab}`).classList.add('active');
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });

  if (tab === 'taxi' && taxiMap) {
    setTimeout(() => taxiMap.invalidateSize(), 100);
  } else if (tab === 'food') {
    loadCafes().then(renderFoodScreen);
  } else if (tab === 'psy') {
    fetch('/api/settings')
      .then((r) => r.json())
      .then((s) => {
        psychologistOnline = s.psychologistOnline !== false;
        renderPsyScreen();
      })
      .catch(() => renderPsyScreen());
  } else if (tab === 'orders') {
    renderOrdersScreen();
  }
}

// ==================== TAXI LOGIC ====================
function renderOnlineDriversOnMap(drivers) {
  if (!taxiMap) return;
  nearbyCarMarkers.forEach((m) => m.remove());
  nearbyCarMarkers = [];
  if (activeTaxiOrder && activeTaxiOrder.status !== 'completed' && activeTaxiOrder.status !== 'cancelled') return;

  drivers.forEach((d) => {
    if (d.lat && d.lng) {
      nearbyCarMarkers.push(taxiMap.addPin(d.lat, d.lng, markerPinHtml('🚕', '#181820', '#FCE000'), 120));
    }
  });
}

function updateUserLocationOnMap(lat, lng, recenter = true) {
  if (!taxiMap) return;
  if (!userPulseMarker) {
    userPulseMarker = taxiMap.addPin(lat, lng, userPulseHtml(), 500);
  } else {
    userPulseMarker.setLatLng(lat, lng);
  }
  if (recenter) {
    taxiMap.setView(lat, lng, 15);
  }
  if (!activeTaxiOrder) {
    pickupPoint = { lat, lng, label: pickupPoint.label };
    if (pickupMarker) pickupMarker.setLatLng(lat, lng);
    reverseGeocode(lat, lng).then((addr) => {
      pickupPoint.label = addr;
      const el = document.getElementById('pickup-input');
      if (el) el.value = addr;
    });
  }
}

async function initTaxiMap() {
  taxiMap = await createDarkMap('taxi-map', [pickupPoint.lat, pickupPoint.lng], 14);

  userPulseMarker = taxiMap.addPin(pickupPoint.lat, pickupPoint.lng, userPulseHtml(), 500);
  pickupMarker = taxiMap.addPin(pickupPoint.lat, pickupPoint.lng, markerPinHtml('📍', '#FCE000', '#000'), 200);

  // Automatically detect and show user's real GPS location on startup
  if (navigator.geolocation) {
    navigator.geolocation.getCurrentPosition(
      (pos) => updateUserLocationOnMap(pos.coords.latitude, pos.coords.longitude, true),
      () => {},
      { enableHighAccuracy: true, timeout: 8000 }
    );
    navigator.geolocation.watchPosition(
      (pos) => {
        if (userPulseMarker) userPulseMarker.setLatLng(pos.coords.latitude, pos.coords.longitude);
      },
      () => {},
      { enableHighAccuracy: true }
    );
  }

  reverseGeocode(pickupPoint.lat, pickupPoint.lng).then((addr) => {
    pickupPoint.label = addr;
    document.getElementById('pickup-input').value = addr;
  });

  taxiMap.onClick(async (lat, lng) => {
    if (!pickMode) return; // Only pick point when user explicitly pressed "Xaritadan tanlash"!
    if (activeTaxiOrder && activeTaxiOrder.status !== 'completed' && activeTaxiOrder.status !== 'cancelled') return;
    const addr = await reverseGeocode(lat, lng);

    if (pickMode === 'pickup') {
      pickupPoint = { lat, lng, label: addr };
      document.getElementById('pickup-input').value = addr;
      pickupMarker.setLatLng(lat, lng);
    } else if (pickMode === 'dropoff') {
      dropoffPoint = { lat, lng, label: addr };
      document.getElementById('dropoff-input').value = addr;
      if (!dropoffMarker) {
        dropoffMarker = taxiMap.addPin(lat, lng, markerPinHtml('🏁', '#ffffff', '#000'), 220);
      } else {
        dropoffMarker.setLatLng(lat, lng);
      }
    }

    pickMode = null;
    renderTaxiTexts();

    if (pickupPoint && dropoffPoint) {
      await updateRoute();
    }
  });
}

async function updateRoute() {
  if (!pickupPoint || !dropoffPoint || !taxiMap) return;
  const info = await fetchRoute(pickupPoint.lat, pickupPoint.lng, dropoffPoint.lat, dropoffPoint.lng);
  routeInfo = info;

  if (routeLine) routeLine.remove();
  routeLine = taxiMap.addPolyline(info.coords, '#FCE000', 5);
  taxiMap.fitBounds(info.coords);
  renderTaxiTexts();
}

function updateDriverMarker(lat, lng) {
  if (!taxiMap) return;
  if (!driverMarker) {
    driverMarker = taxiMap.addPin(lat, lng, markerPinHtml('🚕', '#111116', '#FCE000'), 300);
  } else {
    driverMarker.setLatLng(lat, lng);
  }
}

function calcTariffPrice(tariff) {
  if (!dropoffPoint || !routeInfo.distanceKm) {
    return tariff.base;
  }
  const km = routeInfo.distanceKm;
  return Math.round((tariff.base + km * tariff.perKm) / 500) * 500;
}

function renderTaxiTexts() {
  const pickupEl = document.getElementById('pickup-input');
  const dropoffEl = document.getElementById('dropoff-input');
  const hintPill = document.getElementById('map-hint-pill');
  const btnPickPickup = document.getElementById('btn-pick-pickup');
  const btnPickDropoff = document.getElementById('btn-pick-dropoff');

  pickupEl.placeholder = t('fromWhere', currentLang);
  if (pickupPoint && !pickupEl.value) pickupEl.value = pickupPoint.label;
  dropoffEl.placeholder = t('toWhere', currentLang);

  btnPickPickup.textContent = t('pickOnMap', currentLang);
  btnPickDropoff.textContent = t('pickOnMap', currentLang);
  btnPickPickup.classList.toggle('active', pickMode === 'pickup');
  btnPickDropoff.classList.toggle('active', pickMode === 'dropoff');

  if (pickMode === 'pickup') {
    hintPill.style.display = 'block';
    hintPill.textContent = t('tapMapPickup', currentLang);
  } else if (pickMode === 'dropoff') {
    hintPill.style.display = 'block';
    hintPill.textContent = t('tapMapDropoff', currentLang);
  } else {
    hintPill.style.display = 'none';
  }

  const summary = document.getElementById('route-summary');
  if (dropoffPoint && routeInfo.distanceKm > 0) {
    summary.style.display = 'flex';
    document.getElementById('route-dist-label').textContent = `${t('distance', currentLang)}: ${routeInfo.distanceKm} ${t('km', currentLang)}`;
    document.getElementById('route-dur-label').textContent = `${t('duration', currentLang)}: ~${routeInfo.durationMin} ${t('min', currentLang)}`;
  } else {
    summary.style.display = 'none';
  }

  // Render Tariffs (compact like Yandex Go, hidden until destination is chosen so map stays wide open!)
  const tariffsRow = document.getElementById('tariffs-row');
  const orderBtn = document.getElementById('btn-order-taxi');
  if (!dropoffPoint) {
    tariffsRow.style.display = 'none';
    orderBtn.style.display = 'none';
  } else {
    tariffsRow.style.display = 'flex';
    orderBtn.style.display = 'flex';
  }

  tariffsRow.innerHTML = TARIFFS.map((tr) => {
    const price = calcTariffPrice(tr);
    const priceLabel = dropoffPoint && routeInfo.distanceKm ? formatPrice(price) : `~${formatPrice(price)}`;
    return `
      <div class="tariff-card ${selectedTariff === tr.id ? 'active' : ''}" data-tariff="${tr.id}">
        <div class="tariff-emoji">${tr.icon}</div>
        <div class="tariff-name">${t(tr.key, currentLang)}</div>
        <div class="tariff-price">${priceLabel}</div>
        <div class="tariff-eta">~${tr.eta} ${t('min', currentLang)}</div>
      </div>
    `;
  }).join('');

  tariffsRow.querySelectorAll('.tariff-card').forEach((card) => {
    card.onclick = () => {
      selectedTariff = card.dataset.tariff;
      renderTaxiTexts();
    };
  });

  document.getElementById('btn-order-taxi').textContent = t('orderTaxi', currentLang);

  if (activeTaxiOrder) {
    renderActiveTaxiView();
  }
}

function resetRideMapState() {
  activeTaxiOrder = null;
  dropoffPoint = null;
  routeInfo = { distanceKm: 0, durationMin: 0, coords: [] };
  const dInput = document.getElementById('dropoff-input');
  if (dInput) dInput.value = '';
  if (routeLine) { routeLine.remove(); routeLine = null; }
  if (dropoffMarker) { dropoffMarker.remove(); dropoffMarker = null; }
  if (driverMarker) { driverMarker.remove(); driverMarker = null; }
  renderTaxiTexts();
}

function renderActiveTaxiView() {
  const bookingView = document.getElementById('taxi-booking-view');
  const activeView = document.getElementById('taxi-active-view');

  if (!activeTaxiOrder || activeTaxiOrder.status === 'cancelled' || (activeTaxiOrder.status === 'completed' && activeTaxiOrder.rated)) {
    bookingView.style.display = 'block';
    activeView.style.display = 'none';
    return;
  }

  bookingView.style.display = 'none';
  activeView.style.display = 'block';

  if (activeTaxiOrder.status === 'completed' && !activeTaxiOrder.rated) {
    activeView.innerHTML = `
      <div class="active-ride-box" style="text-align:center;">
        <div style="font-size:18px; font-weight:800; margin-bottom:6px;">${t('tripCompleted', currentLang)}</div>
        <div style="font-size:13px; color:#9a9aa8; margin-bottom:12px;">${t('rateDriverTitle', currentLang)}</div>
        <div style="display:flex; justify-content:center; gap:10px; margin-bottom:12px;">
          ${[1, 2, 3, 4, 5].map((s) => `<button class="lang-btn" data-star="${s}" style="font-size:22px; padding:8px 12px; background:#22222d; color:#FCE000;">★</button>`).join('')}
        </div>
      </div>
    `;
    activeView.querySelectorAll('[data-star]').forEach((btn) => {
      btn.onclick = async () => {
        await fetch(`/api/orders/${activeTaxiOrder.id}/rate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ stars: Number(btn.dataset.star) })
        });
        resetRideMapState();
        renderActiveTaxiView();
      };
    });
    return;
  }

  const statusMap = {
    searching: t('searchingDriver', currentLang),
    accepted: t('driverArriving', currentLang),
    arrived: t('driverArrived', currentLang),
    on_trip: t('onTrip', currentLang)
  };

  const drv = activeTaxiOrder.driver;
  const driverFirstName = drv ? drv.firstName || (drv.name || '').split(' ')[0] : '';
  const driverCarModel = drv ? drv.carModel || (drv.car || '').split('•')[0].trim() : '';
  const driverPlate = drv ? drv.plate || (drv.car || '').split('•')[1]?.trim() || '' : '';

  const driverHtml = drv
    ? `
      <div style="display:flex; justify-content:space-between; align-items:center; margin-top:8px; padding-top:8px; border-top:1px solid rgba(255,255,255,0.08);">
        <div>
          <div style="font-weight:800; font-size:15px;">👤 ${driverFirstName}</div>
          <div style="font-size:12px; color:#9a9aa8;">${driverCarModel}</div>
        </div>
        ${
          driverPlate
            ? `<div style="background:#22222d; border:1px solid rgba(255,255,255,0.16); padding:5px 10px; border-radius:8px; font-weight:800; font-size:12px; color:#fff; letter-spacing:0.6px;">
                ${driverPlate}
              </div>`
            : ''
        }
      </div>
    `
    : '';

  activeView.innerHTML = `
    <div class="active-ride-box">
      <div class="ride-status-badge">
        <span class="pulse-dot"></span>
        <span>${statusMap[activeTaxiOrder.status] || activeTaxiOrder.status}</span>
      </div>
      <div style="font-size:13px; color:#d4d4de;">
        📍 ${activeTaxiOrder.pickup.label} → 🏁 ${activeTaxiOrder.dropoff.label}
      </div>
      <div style="font-size:16px; font-weight:800; color:#FCE000; margin-top:6px;">
        ${formatPrice(activeTaxiOrder.price)}
      </div>
      ${driverHtml}
    </div>
    <button class="btn-danger" id="btn-cancel-taxi">${t('cancelOrder', currentLang)}</button>
  `;

  document.getElementById('btn-cancel-taxi').onclick = async () => {
    if (!confirm(t('confirmCancelOrder', currentLang))) return;
    await fetch(`/api/orders/${activeTaxiOrder.id}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'cancelled' })
    });
    resetRideMapState();
    renderActiveTaxiView();
  };
}

// ==================== FOOD LOGIC (YANDEX EATS STYLE) ====================
async function loadCafes() {
  const res = await fetch('/api/cafes');
  cafes = await res.json();
}

function renderFoodScreen() {
  const container = document.getElementById('food-container');

  if (foodView === 'tracking' && activeFoodOrder) {
    renderFoodTracking();
    return;
  }

  if (foodView === 'menu' && selectedCafe) {
    renderCafeMenu(container);
    return;
  }

  // Cafe list view
  container.innerHTML = `
    <div class="section-header">
      <div class="section-title">${t('foodTitle', currentLang)}</div>
      <div class="section-sub">${t('foodSubtitle', currentLang)}</div>
    </div>
    <div class="search-box">
      <span>🔍</span>
      <input id="cafe-search-input" placeholder="${t('searchCafes', currentLang)}" />
    </div>
    <div id="cafes-list"></div>
  `;

  const renderList = (filter = '') => {
    const listEl = document.getElementById('cafes-list');
    const q = filter.toLowerCase();
    const filtered = cafes.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        pickLocalized(c.cuisine, currentLang).toLowerCase().includes(q)
    );

    listEl.innerHTML =
      filtered.length === 0
        ? `<div style="text-align:center; color:#9a9aa8; padding:40px 12px; font-size:14px;">${t('noCafesYet', currentLang)}</div>`
        : filtered
            .map(
              (cafe) => `
      <div class="cafe-card" data-cafe-id="${cafe.id}">
        <div class="cafe-avatar">${cafe.image || '🍽️'}</div>
        <div class="cafe-meta">
          <div class="cafe-name">${cafe.name}</div>
          <div class="cafe-cuisine">${pickLocalized(cafe.cuisine, currentLang)}</div>
          <div class="cafe-badges">
            <span class="badge-pill rating">⭐ ${cafe.rating}</span>
            <span class="badge-pill">🕒 ${cafe.deliveryTime} ${t('deliveryMin', currentLang)}</span>
            <span class="badge-pill" style="color:#22c55e;">● ${t('openNow', currentLang)}</span>
          </div>
        </div>
      </div>
    `
            )
            .join('');

    listEl.querySelectorAll('.cafe-card').forEach((card) => {
      card.onclick = () => {
        selectedCafe = cafes.find((c) => c.id === card.dataset.cafeId);
        cart = {};
        foodView = 'menu';
        renderFoodScreen();
      };
    });
  };

  renderList();
  document.getElementById('cafe-search-input').oninput = (e) => renderList(e.target.value);
}

function renderCafeMenu(container) {
  const totalAmount = Object.entries(cart).reduce((sum, [itemId, qty]) => {
    const item = selectedCafe.menu.find((m) => m.id === itemId);
    return sum + (item ? item.price * qty : 0);
  }, 0);
  const totalCount = Object.values(cart).reduce((a, b) => a + b, 0);

  container.innerHTML = `
    <button class="btn-secondary" id="btn-back-cafes" style="margin-bottom:14px; width:auto; padding:8px 14px;">
      ← ${t('backToCafes', currentLang)}
    </button>
    <div class="cafe-card" style="cursor:default;">
      <div class="cafe-avatar">${selectedCafe.image || '🍽️'}</div>
      <div class="cafe-meta">
        <div class="cafe-name">${selectedCafe.name}</div>
        <div class="cafe-cuisine">${pickLocalized(selectedCafe.cuisine, currentLang)}</div>
        <div class="cafe-badges">
          <span class="badge-pill rating">⭐ ${selectedCafe.rating}</span>
          <span class="badge-pill">📍 ${selectedCafe.address}</span>
        </div>
      </div>
    </div>

    <div style="font-size:16px; font-weight:800; margin:14px 0 10px;">${t('menu', currentLang)}</div>
    <div>
      ${selectedCafe.menu
        .map((item) => {
          const qty = cart[item.id] || 0;
          return `
        <div class="menu-item-card">
          <div class="menu-emoji">${item.emoji || '🍲'}</div>
          <div class="menu-info">
            <div class="menu-name">${pickLocalized(item.name, currentLang)}</div>
            <div class="menu-desc">${pickLocalized(item.description, currentLang)}</div>
            <div class="menu-price">${formatPrice(item.price)}</div>
          </div>
          ${
            qty === 0
              ? `<button class="add-btn" data-add="${item.id}">+ ${t('addToCart', currentLang)}</button>`
              : `<div class="qty-controls">
                  <button data-dec="${item.id}">−</button>
                  <span>${qty}</span>
                  <button data-inc="${item.id}">+</button>
                </div>`
          }
        </div>
      `;
        })
        .join('')}
    </div>

    ${
      totalCount > 0
        ? `
      <div class="floating-cart-bar">
        <div style="background:#181820; border:1px solid rgba(252,224,0,0.3); border-radius:18px; padding:12px; margin-bottom:8px;">
          <label class="field-label">${t('deliveryAddress', currentLang)}</label>
          <input class="text-input" id="food-address-input" value="${pickupPoint.label}" style="padding:10px 12px;" />
        </div>
        <button class="btn-primary" id="btn-place-food-order">
          <span>${t('placeFoodOrder', currentLang)} (${totalCount})</span>
          <span>• ${formatPrice(totalAmount)}</span>
        </button>
      </div>
    `
        : ''
    }
  `;

  document.getElementById('btn-back-cafes').onclick = () => {
    foodView = 'list';
    renderFoodScreen();
  };

  container.querySelectorAll('[data-add]').forEach((b) => {
    b.onclick = () => {
      cart[b.dataset.add] = 1;
      renderFoodScreen();
    };
  });
  container.querySelectorAll('[data-inc]').forEach((b) => {
    b.onclick = () => {
      cart[b.dataset.inc] = (cart[b.dataset.inc] || 0) + 1;
      renderFoodScreen();
    };
  });
  container.querySelectorAll('[data-dec]').forEach((b) => {
    b.onclick = () => {
      const id = b.dataset.dec;
      if (cart[id] > 1) cart[id]--;
      else delete cart[id];
      renderFoodScreen();
    };
  });

  const placeBtn = document.getElementById('btn-place-food-order');
  if (placeBtn) {
    placeBtn.onclick = async () => {
      const deliveryAddr = document.getElementById('food-address-input').value.trim() || pickupPoint.label;
      const items = Object.entries(cart).map(([id, qty]) => {
        const m = selectedCafe.menu.find((x) => x.id === id);
        return { id, name: pickLocalized(m.name, currentLang), price: m.price, qty };
      });
      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'food',
          cafeId: selectedCafe.id,
          cafeName: selectedCafe.name,
          items,
          price: totalAmount,
          pickup: { lat: selectedCafe.lat, lng: selectedCafe.lng, label: selectedCafe.name },
          dropoff: { lat: pickupPoint.lat, lng: pickupPoint.lng, label: deliveryAddr }
        })
      });
      activeFoodOrder = await res.json();
      cart = {};
      foodView = 'tracking';
      renderFoodTracking();
    };
  }
}

let foodCourierMarker = null;

function updateFoodCourierMarker(lat, lng) {
  if (!foodMap) return;
  if (!foodCourierMarker) {
    foodCourierMarker = foodMap.addPin(lat, lng, markerPinHtml('🛵', '#111116', '#FCE000'), 300);
  } else {
    foodCourierMarker.setLatLng(lat, lng);
  }
}

async function renderFoodTracking() {
  const container = document.getElementById('food-container');
  const statusMap = {
    searching: t('searchingCourier', currentLang),
    accepted: t('statusCourierOnWay', currentLang),
    arrived: t('statusCourierOnWay', currentLang),
    on_trip: t('statusCourierOnWay', currentLang),
    completed: t('statusDelivered', currentLang)
  };
  const drv = activeFoodOrder.driver;
  const drvFirst = drv ? drv.firstName || (drv.name || '').split(' ')[0] : '';
  const drvCar = drv ? drv.carModel || '' : '';
  const drvPlate = drv ? drv.plate || '' : '';

  container.innerHTML = `
    <div class="section-header">
      <div class="section-title">🛵 ${t('liveTrackingTitle', currentLang)}</div>
      <div class="section-sub">${activeFoodOrder.cafeName} → ${activeFoodOrder.dropoff.label}</div>
    </div>

    <div id="food-tracking-map"></div>

    <div class="active-ride-box">
      <div class="ride-status-badge">
        <span class="pulse-dot"></span>
        <span id="food-status-text">${statusMap[activeFoodOrder.status] || t('searchingCourier', currentLang)}</span>
      </div>
      <div style="font-size:14px; font-weight:700; margin-bottom:4px;">
        ${activeFoodOrder.items.map((i) => `${i.qty}× ${i.name}`).join(', ')}
      </div>
      <div style="font-size:16px; font-weight:800; color:#FCE000;">
        ${t('total', currentLang)}: ${formatPrice(activeFoodOrder.price)}
      </div>
      ${
        drv
          ? `<div style="display:flex; justify-content:space-between; align-items:center; margin-top:8px; padding-top:8px; border-top:1px solid rgba(255,255,255,0.08);">
              <div>
                <div style="font-weight:800; font-size:14px;">👤 ${drvFirst}</div>
                <div style="font-size:12px; color:#9a9aa8;">${drvCar}</div>
              </div>
              ${drvPlate ? `<div style="background:#22222d; padding:4px 8px; border-radius:8px; font-weight:800; font-size:12px;">${drvPlate}</div>` : ''}
            </div>`
          : ''
      }
    </div>

    <button class="btn-secondary" id="btn-order-more-food">${t('orderMore', currentLang)}</button>
  `;

  document.getElementById('btn-order-more-food').onclick = () => {
    foodView = 'list';
    renderFoodScreen();
  };

  if (foodMap) {
    foodMap.destroy();
    foodMap = null;
    foodCourierMarker = null;
  }
  const from = activeFoodOrder.pickup;
  const to = activeFoodOrder.dropoff;
  foodMap = await createDarkMap('food-tracking-map', [from.lat, from.lng], 13);

  foodMap.addPin(from.lat, from.lng, markerPinHtml('🍔', '#FCE000', '#000'), 150);
  foodMap.addPin(to.lat, to.lng, markerPinHtml('🏠', '#22c55e', '#000'), 150);

  const route = await fetchRoute(from.lat, from.lng, to.lat, to.lng);
  foodMap.addPolyline(route.coords, '#FCE000', 4);
  foodMap.fitBounds(route.coords);

  if (drv && drv.lat && drv.lng) {
    updateFoodCourierMarker(drv.lat, drv.lng);
  }
}

// ==================== PSYCHOLOGIST LOGIC ====================
function renderPsyScreen() {
  const container = document.getElementById('psy-container');

  if (!psychologistOnline) {
    container.innerHTML = `
      <div class="section-header">
        <div class="section-title">🧠 ${t('psyTitle', currentLang)}</div>
      </div>
      <div class="form-card" style="text-align:center; padding:32px 18px;">
        <div style="font-size:44px; margin-bottom:10px;">⏸️</div>
        <div style="font-size:16px; font-weight:800; color:#f87171;">${t('psyOfflineMsg', currentLang)}</div>
      </div>
    `;
    return;
  }

  if (psyResult) {
    container.innerHTML = `
      <div class="section-header">
        <div class="section-title">🧠 ${t('psyTitle', currentLang)}</div>
      </div>
      <div class="form-card" style="text-align:center; padding:24px 16px;">
        <div style="font-size:48px; margin-bottom:10px;">✅</div>
        <div style="font-size:18px; font-weight:800; margin-bottom:8px;">${t('psySuccessTitle', currentLang)}</div>
        <div style="font-size:13px; color:#9a9aa8; margin-bottom:18px;">
          ${psyResult.telegramSent ? t('psySuccessBot', currentLang) : t('psySuccessManual', currentLang)}
        </div>
        ${
          psyResult.telegramDeepLink
            ? `<a href="${psyResult.telegramDeepLink}" target="_blank" class="btn-primary" style="text-decoration:none; margin-bottom:10px;">
                ✈️ ${t('openTelegramBtn', currentLang)} (${psyResult.telegramTarget})
              </a>`
            : ''
        }
        <button class="btn-secondary" id="btn-new-psy">${t('newPsyRequest', currentLang)}</button>
      </div>
    `;
    document.getElementById('btn-new-psy').onclick = () => {
      psyResult = null;
      psyGender = '';
      renderPsyScreen();
    };
    return;
  }

  container.innerHTML = `
    <div class="section-header">
      <div class="section-title">🧠 ${t('psyTitle', currentLang)}</div>
      <div class="section-sub">${t('psySubtitle', currentLang)}</div>
    </div>

    <div class="form-card">
      <div id="psy-error" class="error-banner" style="display:none;"></div>

      <div class="field-group">
        <label class="field-label">${t('genderLabel', currentLang)}</label>
        <div class="gender-grid">
          <button type="button" class="gender-btn ${psyGender === 'male' ? 'active' : ''}" data-gender="male">
            👨 ${t('genderMale', currentLang)}
          </button>
          <button type="button" class="gender-btn ${psyGender === 'female' ? 'active' : ''}" data-gender="female">
            👩 ${t('genderFemale', currentLang)}
          </button>
        </div>
      </div>

      <div class="field-group">
        <label class="field-label">${t('firstNameLabel', currentLang)}</label>
        <input class="text-input" id="psy-first" placeholder="${t('firstNamePlaceholder', currentLang)}" />
      </div>

      <div class="field-group">
        <label class="field-label">${t('lastNameLabel', currentLang)}</label>
        <input class="text-input" id="psy-last" placeholder="${t('lastNamePlaceholder', currentLang)}" />
      </div>

      <div class="field-group">
        <label class="field-label">${t('phoneLabel', currentLang)}</label>
        <input class="text-input" id="psy-phone" type="tel" placeholder="${t('phonePlaceholder', currentLang)}" />
      </div>

      <div class="field-group">
        <label class="field-label">${t('noteLabel', currentLang)}</label>
        <textarea class="text-input" id="psy-note" placeholder="${t('notePlaceholder', currentLang)}"></textarea>
      </div>

      <button class="btn-primary" id="btn-submit-psy">${t('submitPsy', currentLang)}</button>
    </div>
  `;

  container.querySelectorAll('.gender-btn').forEach((btn) => {
    btn.onclick = () => {
      psyGender = btn.dataset.gender;
      container.querySelectorAll('.gender-btn').forEach((b) => b.classList.toggle('active', b === btn));
    };
  });

  attachPhoneMask(document.getElementById('psy-phone'));

  document.getElementById('btn-submit-psy').onclick = async () => {
    const firstName = document.getElementById('psy-first').value.trim();
    const lastName = document.getElementById('psy-last').value.trim();
    const phone = document.getElementById('psy-phone').value.trim();
    const note = document.getElementById('psy-note').value.trim();
    const errEl = document.getElementById('psy-error');

    if (!psyGender || !firstName || !lastName || !phone) {
      errEl.textContent = t('psyRequiredError', currentLang);
      errEl.style.display = 'block';
      return;
    }

    errEl.style.display = 'none';
    const res = await fetch('/api/psychologist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gender: psyGender, firstName, lastName, phone, note, lang: currentLang })
    });
    psyResult = await res.json();
    renderPsyScreen();
  };
}

// ==================== ORDERS HISTORY ====================
async function renderOrdersScreen() {
  const container = document.getElementById('orders-container');
  const res = await fetch('/api/orders');
  const orders = await res.json();

  container.innerHTML = `
    <div class="section-header">
      <div class="section-title">🧾 ${t('ordersTitle', currentLang)}</div>
    </div>
    ${
      orders.length === 0
        ? `<div style="text-align:center; color:#9a9aa8; padding:40px 0;">${t('noOrdersYet', currentLang)}</div>`
        : orders
            .map(
              (o) => `
          <div class="active-ride-box" style="border-color:rgba(255,255,255,0.08);">
            <div style="display:flex; justify-content:space-between; margin-bottom:6px;">
              <span style="font-weight:800;">
                ${o.type === 'food' ? '🍔 ' + t('foodOrderLabel', currentLang) : '🚕 ' + t('taxiOrderLabel', currentLang)}
              </span>
              <span style="color:#FCE000; font-weight:800;">${formatPrice(o.price)}</span>
            </div>
            <div style="font-size:12px; color:#9a9aa8;">
              ${o.pickup?.label || ''} → ${o.dropoff?.label || ''}
            </div>
            <div style="font-size:11px; color:#22c55e; font-weight:700; margin-top:6px;">
              #${o.id} • ${o.status.toUpperCase()}
            </div>
          </div>
        `
            )
            .join('')
    }
  `;
}

function renderAuthOverlay() {
  const overlay = document.getElementById('auth-overlay');
  if (currentUser) {
    overlay.style.display = 'none';
    return;
  }
  overlay.style.display = 'flex';
  document.getElementById('auth-title').textContent = t('regTitle', currentLang);
  document.getElementById('auth-sub').textContent = t('regSubtitle', currentLang);
  document.getElementById('auth-name-lbl').textContent = t('regName', currentLang);
  document.getElementById('auth-name').placeholder = t('regNamePh', currentLang);
  document.getElementById('auth-phone-lbl').textContent = t('regPhone', currentLang);
  document.getElementById('btn-auth-submit').textContent = t('regSubmit', currentLang);
  attachPhoneMask(document.getElementById('auth-phone'));
}

// ==================== INIT & EVENT LISTENERS ====================
document.addEventListener('DOMContentLoaded', () => {
  renderAuthOverlay();

  document.getElementById('btn-auth-submit').onclick = async () => {
    const name = document.getElementById('auth-name').value.trim();
    const phone = document.getElementById('auth-phone').value.trim();
    const digits = phone.replace(/\D/g, '');
    const errEl = document.getElementById('auth-err');
    if (!name || digits.length < 12) {
      errEl.textContent = t('regRequired', currentLang);
      errEl.style.display = 'block';
      return;
    }
    errEl.style.display = 'none';
    const btn = document.getElementById('btn-auth-submit');
    btn.disabled = true;
    try {
      const res = await fetch('/api/users/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, phone })
      });
      if (!res.ok) throw new Error('Server error');
      currentUser = await res.json();
      localStorage.setItem('pixel_client_user', JSON.stringify(currentUser));
      renderAuthOverlay();
      if (taxiMap) setTimeout(() => taxiMap.invalidateSize(), 100);
    } catch (e) {
      errEl.textContent = 'Server bilan aloqa xatosi. Qayta urinib ko‘ring.';
      errEl.style.display = 'block';
    } finally {
      btn.disabled = false;
    }
  };

  connectWS();
  try {
    initTaxiMap();
  } catch (e) {
    console.error('Map init error:', e);
  }
  applyLanguage();

  document.querySelectorAll('.lang-btn').forEach((btn) => {
    btn.onclick = () => {
      currentLang = btn.dataset.lang;
      setLang(currentLang);
      applyLanguage();
      renderAuthOverlay();
    };
  });

  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.onclick = () => switchTab(btn.dataset.tab);
  });

  document.getElementById('btn-pick-pickup').onclick = () => {
    pickMode = pickMode === 'pickup' ? null : 'pickup';
    renderTaxiTexts();
  };
  document.getElementById('btn-pick-dropoff').onclick = () => {
    pickMode = pickMode === 'dropoff' ? null : 'dropoff';
    renderTaxiTexts();
  };

  document.getElementById('btn-map-theme').onclick = () => {
    document.body.classList.toggle('map-day');
    document.getElementById('btn-map-theme').textContent = document.body.classList.contains('map-day') ? '🌙' : '☀️';
  };

  // Swipeable / draggable up & down bottom sheet
  const taxiSheet = document.getElementById('taxi-sheet');
  const handle = document.querySelector('#taxi-sheet .sheet-handle');
  if (handle && taxiSheet) {
    let startY = 0;
    let isCollapsed = false;
    const setCollapsed = (val) => {
      isCollapsed = val;
      const bView = document.getElementById('taxi-booking-view');
      const aView = document.getElementById('taxi-active-view');
      const target = activeTaxiOrder ? aView : bView;
      if (isCollapsed) {
        target.style.maxHeight = '48px';
        target.style.overflow = 'hidden';
      } else {
        target.style.maxHeight = '';
        target.style.overflow = '';
      }
    };

    handle.addEventListener('touchstart', (e) => {
      startY = e.touches[0].clientY;
    }, { passive: true });
    handle.addEventListener('touchend', (e) => {
      const endY = e.changedTouches[0].clientY;
      if (endY - startY > 25) setCollapsed(true);
      else if (startY - endY > 25) setCollapsed(false);
      else setCollapsed(!isCollapsed);
    });
    handle.onclick = () => setCollapsed(!isCollapsed);
  }

  document.getElementById('btn-locate').onclick = () => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        updateUserLocationOnMap(pos.coords.latitude, pos.coords.longitude, true);
        if (dropoffPoint) updateRoute();
      },
      (err) => {
        if (location.protocol !== 'https:' && location.hostname !== 'localhost') {
          alert('iPhone/Android brauzerda aniq GPS faqat HTTPS (serverga joylangandan keyin) da ishlaydi.');
        }
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  // Allow typing destination address with live place-name suggestions
  const dropoffEl = document.getElementById('dropoff-input');
  const sugBox = document.getElementById('address-suggestions');
  let searchDebounce = null;

  async function selectDropoffPlace(lat, lng, label) {
    dropoffPoint = { lat, lng, label };
    dropoffEl.value = label;
    sugBox.style.display = 'none';
    if (!dropoffMarker) {
      dropoffMarker = taxiMap.addPin(lat, lng, markerPinHtml('🏁', '#ffffff', '#000'), 220);
    } else {
      dropoffMarker.setLatLng(lat, lng);
    }
    await updateRoute();
  }

  dropoffEl.addEventListener('input', () => {
    const q = dropoffEl.value.trim();
    clearTimeout(searchDebounce);
    if (q.length < 3) {
      sugBox.style.display = 'none';
      return;
    }
    searchDebounce = setTimeout(async () => {
      const results = await searchAddress(q);
      if (!results.length) {
        sugBox.style.display = 'none';
        return;
      }
      sugBox.innerHTML = results
        .map(
          (r, idx) =>
            `<div data-sug="${idx}" style="padding:9px 10px; font-size:13px; border-radius:10px; cursor:pointer; border-bottom:1px solid rgba(255,255,255,0.05);">📍 ${r.name}</div>`
        )
        .join('');
      sugBox.style.display = 'block';
      sugBox.querySelectorAll('[data-sug]').forEach((el) => {
        el.onclick = () => {
          const item = results[Number(el.dataset.sug)];
          selectDropoffPlace(parseFloat(item.lat), parseFloat(item.lon), item.name);
        };
      });
    }, 350);
  });

  dropoffEl.addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter') return;
    const q = dropoffEl.value.trim();
    if (!q) return;
    const results = await searchAddress(q);
    if (results.length > 0) {
      selectDropoffPlace(parseFloat(results[0].lat), parseFloat(results[0].lon), results[0].name || q);
    }
  });

  document.getElementById('btn-order-taxi').onclick = async () => {
    if (!dropoffPoint) {
      alert(t('selectDestinationFirst', currentLang));
      return;
    }
    const tariffObj = TARIFFS.find((x) => x.id === selectedTariff);
    const price = calcTariffPrice(tariffObj);

    const res = await fetch('/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'taxi',
        tariff: selectedTariff,
        price,
        distanceKm: routeInfo.distanceKm,
        durationMin: routeInfo.durationMin,
        pickup: pickupPoint,
        dropoff: dropoffPoint
      })
    });
    activeTaxiOrder = await res.json();
    renderActiveTaxiView();
  };
});
