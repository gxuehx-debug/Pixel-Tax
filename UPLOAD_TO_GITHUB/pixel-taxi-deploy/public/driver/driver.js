import { t, getLang, setLang } from '/shared/i18n.js';
import { attachPhoneMask } from '/shared/phone.js';
import { DEFAULT_CENTER, createDarkMap, markerPinHtml, userPulseHtml, fetchRoute } from '/shared/map.js';

let DRIVER_PROFILE = JSON.parse(localStorage.getItem('pixel_driver_user') || 'null');
let DRIVER_ID = DRIVER_PROFILE ? DRIVER_PROFILE.id : 'driver-guest';

let currentLang = getLang();
let isOnline = true;
let ws = null;
let driverMap = null;
let driverMarker = null;
let pickupMarker = null;
let dropoffMarker = null;
let routeLine = null;

let incomingOrder = null;
let activeOrder = null;
let earnings = 0;
let completedCount = 0;

function formatPrice(num) {
  return Number(num || 0).toLocaleString('ru-RU') + ' ' + t('sum', currentLang);
}

function sendDriverPresence() {
  if (!ws || ws.readyState !== WebSocket.OPEN || !DRIVER_PROFILE) return;
  ws.send(
    JSON.stringify({
      type: 'driver_presence',
      payload: {
        id: DRIVER_PROFILE.id,
        online: isOnline && !activeOrder,
        lat: DRIVER_PROFILE.lat || DEFAULT_CENTER[0],
        lng: DRIVER_PROFILE.lng || DEFAULT_CENTER[1],
        name: DRIVER_PROFILE.name,
        car: DRIVER_PROFILE.car
      }
    })
  );
}

function connectWS() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${proto}//${location.host}`);
  ws.onopen = () => {
    ws.send(JSON.stringify({ type: 'register', role: 'driver' }));
    sendDriverPresence();
  };
  ws.onmessage = (event) => {
    try {
      const msg = JSON.parse(event.data);
      if (msg.type === 'new_order' && isOnline && !activeOrder) {
        const o = msg.payload;
        if (!o.declinedBy || !o.declinedBy.includes(DRIVER_ID)) {
          incomingOrder = o;
          showOrderOnMap(o);
          renderPanel();
        }
      } else if (msg.type === 'driver_rated') {
        if (msg.payload.driver && DRIVER_PROFILE && msg.payload.driver.id === DRIVER_PROFILE.id) {
          DRIVER_PROFILE.rating = msg.payload.driver.rating;
          localStorage.setItem('pixel_driver_user', JSON.stringify(DRIVER_PROFILE));
          renderPanel();
        }
      } else if (msg.type === 'order_updated') {
        const updated = msg.payload;
        if (incomingOrder && updated.id === incomingOrder.id && updated.status !== 'searching') {
          incomingOrder = null;
          renderPanel();
        }
        if (activeOrder && updated.id === activeOrder.id) {
          if (updated.status === 'cancelled') {
            activeOrder = null;
            clearOrderMap();
          } else {
            activeOrder = updated;
          }
          renderPanel();
        }
      }
    } catch (e) {
      // ignore
    }
  };
  ws.onclose = () => setTimeout(connectWS, 2500);
}

async function pollPendingOrders() {
  if (!isOnline || activeOrder || incomingOrder) return;
  try {
    const res = await fetch('/api/orders');
    const orders = await res.json();
    const pending = orders.find(
      (o) => o.status === 'searching' && (!o.declinedBy || !o.declinedBy.includes(DRIVER_ID))
    );
    if (pending) {
      incomingOrder = pending;
      showOrderOnMap(pending);
      renderPanel();
    }
  } catch (e) {
    // ignore
  }
}

async function initMap() {
  const lat = (DRIVER_PROFILE && DRIVER_PROFILE.lat) || DEFAULT_CENTER[0] + 0.005;
  const lng = (DRIVER_PROFILE && DRIVER_PROFILE.lng) || DEFAULT_CENTER[1] - 0.005;
  driverMap = await createDarkMap('driver-map', [lat, lng], 14);
  driverMarker = driverMap.addPin(lat, lng, userPulseHtml(), 500);

  // Track driver GPS; ONLY broadcast to client when an order is active!
  if (navigator.geolocation) {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords;
        if (DRIVER_PROFILE) {
          DRIVER_PROFILE.lat = latitude;
          DRIVER_PROFILE.lng = longitude;
        }
        driverMarker.setLatLng(latitude, longitude);
        driverMap.setView(latitude, longitude, 15);
      },
      () => {},
      { enableHighAccuracy: true, timeout: 8000 }
    );

    navigator.geolocation.watchPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords;
        if (DRIVER_PROFILE) {
          DRIVER_PROFILE.lat = latitude;
          DRIVER_PROFILE.lng = longitude;
        }
        driverMarker.setLatLng(latitude, longitude);
        if (
          activeOrder &&
          activeOrder.status !== 'completed' &&
          activeOrder.status !== 'cancelled' &&
          ws &&
          ws.readyState === WebSocket.OPEN
        ) {
          ws.send(
            JSON.stringify({
              type: 'driver_location',
              payload: { orderId: activeOrder.id, lat: latitude, lng: longitude }
            })
          );
        }
      },
      () => {},
      { enableHighAccuracy: true }
    );
  }
}

function clearOrderMap() {
  if (pickupMarker) { pickupMarker.remove(); pickupMarker = null; }
  if (dropoffMarker) { dropoffMarker.remove(); dropoffMarker = null; }
  if (routeLine) { routeLine.remove(); routeLine = null; }
}

async function showOrderOnMap(order) {
  clearOrderMap();
  if (!order.pickup || !order.dropoff || !driverMap) return;
  pickupMarker = driverMap.addPin(order.pickup.lat, order.pickup.lng, markerPinHtml('📍', '#FCE000', '#000'), 200);
  dropoffMarker = driverMap.addPin(order.dropoff.lat, order.dropoff.lng, markerPinHtml('🏁', '#ffffff', '#000'), 220);

  const route = await fetchRoute(order.pickup.lat, order.pickup.lng, order.dropoff.lat, order.dropoff.lng);
  routeLine = driverMap.addPolyline(route.coords, '#FCE000', 5);
  driverMap.fitBounds(route.coords);
}

function applyLanguage() {
  document.getElementById('driver-app-title').textContent = t('driverAppName', currentLang);
  document.getElementById('lbl-earnings').textContent = t('todayEarnings', currentLang);
  document.getElementById('lbl-trips').textContent = t('completedTrips', currentLang);
  document.getElementById('lbl-rating').textContent = t('driverRating', currentLang);

  document.querySelectorAll('.lang-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.lang === currentLang);
  });

  renderOnlineToggle();
  renderPanel();
}

function renderOnlineToggle() {
  const toggle = document.getElementById('btn-toggle-online');
  const dot = document.getElementById('online-dot');
  const txt = document.getElementById('online-status-text');
  toggle.classList.toggle('is-online', isOnline);
  dot.style.background = isOnline ? '#22c55e' : '#ef4444';
  txt.textContent = isOnline ? t('driverOnline', currentLang) : t('driverOffline', currentLang);
}

function renderPanel() {
  document.getElementById('stat-earnings').textContent = earnings.toLocaleString('ru-RU');
  document.getElementById('stat-trips').textContent = String(completedCount);
  document.getElementById('stat-rating').textContent =
    DRIVER_PROFILE && DRIVER_PROFILE.rating ? `${DRIVER_PROFILE.rating} ⭐` : '—';

  const panel = document.getElementById('driver-order-panel');

  if (!isOnline) {
    panel.innerHTML = `
      <div style="text-align:center; padding:18px; color:#9a9aa8; font-size:13px;">
        ${t('goOnlineHint', currentLang)}
      </div>
    `;
    return;
  }

  // Incoming order with Accept ("Olish") & Decline ("Bekor qilish") buttons!
  if (incomingOrder) {
    const o = incomingOrder;
    panel.innerHTML = `
      <div class="incoming-card">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
          <span style="background:rgba(252,224,0,0.18); color:#FCE000; font-size:12px; font-weight:800; padding:4px 10px; border-radius:99px;">
            🔔 ${t('newOrderAlert', currentLang)}
          </span>
          <span style="font-size:16px; font-weight:900; color:#FCE000;">${formatPrice(o.price)}</span>
        </div>

        <div style="font-size:13px; margin-bottom:6px;">
          <span style="color:#9a9aa8;">${t('pickupPoint', currentLang)}:</span>
          <strong>${o.pickup?.label || '-'}</strong>
        </div>
        <div style="font-size:13px;">
          <span style="color:#9a9aa8;">${t('dropoffPoint', currentLang)}:</span>
          <strong>${o.dropoff?.label || '-'}</strong>
        </div>

        <div class="action-grid">
          <button class="btn-decline" id="btn-decline-order">✕ ${t('declineOrder', currentLang)}</button>
          <button class="btn-accept" id="btn-accept-order">✓ ${t('acceptOrder', currentLang)}</button>
        </div>
      </div>
    `;

    document.getElementById('btn-accept-order').onclick = async () => {
      const driverPayload = {
        ...DRIVER_PROFILE,
        lat: DEFAULT_CENTER[0] + 0.005,
        lng: DEFAULT_CENTER[1] - 0.005,
        rating: DRIVER_PROFILE.rating || '5.0'
      };
      const res = await fetch(`/api/orders/${o.id}/accept`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ driver: driverPayload })
      });
      if (res.ok) {
        activeOrder = await res.json();
        incomingOrder = null;
        renderPanel();
      } else {
        incomingOrder = null;
        clearOrderMap();
        renderPanel();
      }
    };

    document.getElementById('btn-decline-order').onclick = async () => {
      await fetch(`/api/orders/${o.id}/decline`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ driverId: DRIVER_ID })
      });
      incomingOrder = null;
      clearOrderMap();
      renderPanel();
    };
    return;
  }

  // Active trip view
  if (activeOrder) {
    const o = activeOrder;
    let nextStatus = 'arrived';
    let nextLabel = t('arrivedBtn', currentLang);
    if (o.status === 'arrived') {
      nextStatus = 'on_trip';
      nextLabel = t('startTripBtn', currentLang);
    } else if (o.status === 'on_trip') {
      nextStatus = 'completed';
      nextLabel = t('completeTripBtn', currentLang);
    }

    panel.innerHTML = `
      <div class="active-ride-box">
        <div style="display:flex; justify-content:space-between; margin-bottom:8px;">
          <span style="font-weight:800; color:#22c55e;">#${o.id} • ${o.status.toUpperCase()}</span>
          <span style="font-weight:800; color:#FCE000;">${formatPrice(o.price)}</span>
        </div>
        <div style="font-size:13px; margin-bottom:12px;">
          📍 ${o.pickup?.label} → 🏁 ${o.dropoff?.label}
        </div>
        <div style="display:flex; gap:8px;">
          <button class="btn-primary" id="btn-next-status">${nextLabel}</button>
          <button class="btn-danger" id="btn-cancel-active" style="width:auto; padding:0 16px;">${t('cancelOrder', currentLang)}</button>
        </div>
      </div>
    `;

    document.getElementById('btn-next-status').onclick = async () => {
      const res = await fetch(`/api/orders/${o.id}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus })
      });
      const updated = await res.json();
      if (nextStatus === 'completed') {
        earnings += Number(o.price || 0);
        completedCount += 1;
        activeOrder = null;
        clearOrderMap();
        sendDriverPresence();
      } else {
        activeOrder = updated;
      }
      renderPanel();
    };

    document.getElementById('btn-cancel-active').onclick = async () => {
      if (!confirm(t('confirmCancelOrder', currentLang))) return;
      await fetch(`/api/orders/${o.id}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'cancelled' })
      });
      activeOrder = null;
      clearOrderMap();
      renderPanel();
      sendDriverPresence();
    };
    return;
  }

  // Waiting state
  panel.innerHTML = `
    <div style="text-align:center; padding:18px; color:#9a9aa8; font-size:13px;">
      <div style="font-size:24px; margin-bottom:6px;">📡</div>
      ${t('waitingOrders', currentLang)}
    </div>
  `;
}

function renderDriverAuth() {
  const overlay = document.getElementById('drv-auth-overlay');
  if (DRIVER_PROFILE) {
    overlay.style.display = 'none';
    return;
  }
  overlay.style.display = 'flex';
  document.getElementById('drv-auth-title').textContent = t('drvRegTitle', currentLang);
  document.getElementById('drv-auth-sub').textContent = t('drvRegSubtitle', currentLang);
  document.getElementById('drv-name-lbl').textContent = t('regName', currentLang);
  document.getElementById('drv-name').placeholder = t('regNamePh', currentLang);
  document.getElementById('drv-phone-lbl').textContent = t('regPhone', currentLang);
  document.getElementById('drv-car-lbl').textContent = t('drvRegCar', currentLang);
  document.getElementById('drv-car').placeholder = t('drvRegCarPh', currentLang);
  document.getElementById('drv-plate-lbl').textContent = t('drvRegPlate', currentLang);
  document.getElementById('drv-plate').placeholder = t('drvRegPlatePh', currentLang);
  document.getElementById('btn-drv-auth-submit').textContent = t('regSubmit', currentLang);
  attachPhoneMask(document.getElementById('drv-phone'));
}

document.addEventListener('DOMContentLoaded', async () => {
  renderDriverAuth();

  document.getElementById('btn-drv-auth-submit').onclick = async () => {
    const name = document.getElementById('drv-name').value.trim();
    const phone = document.getElementById('drv-phone').value.trim();
    const car = document.getElementById('drv-car').value.trim();
    const plate = document.getElementById('drv-plate').value.trim();
    const digits = phone.replace(/\D/g, '');
    const errEl = document.getElementById('drv-auth-err');
    if (!name || digits.length < 12 || !car || !plate) {
      errEl.textContent = t('psyRequiredError', currentLang);
      errEl.style.display = 'block';
      return;
    }
    errEl.style.display = 'none';
    const btn = document.getElementById('btn-drv-auth-submit');
    btn.disabled = true;
    try {
      const res = await fetch('/api/drivers/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, phone, car, plate })
      });
      if (!res.ok) throw new Error('Server error');
      DRIVER_PROFILE = await res.json();
      DRIVER_ID = DRIVER_PROFILE.id;
      localStorage.setItem('pixel_driver_user', JSON.stringify(DRIVER_PROFILE));
      renderDriverAuth();
      renderPanel();
      if (driverMap) setTimeout(() => driverMap.invalidateSize(), 100);
    } catch (e) {
      errEl.textContent = 'Server bilan aloqa xatosi. Qayta urinib ko‘ring.';
      errEl.style.display = 'block';
    } finally {
      btn.disabled = false;
    }
  };

  if (DRIVER_PROFILE) {
    try {
      const r = await fetch(`/api/drivers/${DRIVER_PROFILE.id}`);
      if (r.ok) {
        const fresh = await r.json();
        DRIVER_PROFILE = fresh;
        earnings = fresh.earnings || 0;
        completedCount = fresh.completedTrips || 0;
        localStorage.setItem('pixel_driver_user', JSON.stringify(fresh));
      }
    } catch (e) {}
  }

  try {
    initMap();
  } catch (e) {
    console.error('Driver map init error:', e);
  }
  connectWS();
  applyLanguage();
  pollPendingOrders();
  setInterval(pollPendingOrders, 4000);

  document.querySelectorAll('.lang-btn').forEach((btn) => {
    btn.onclick = () => {
      currentLang = btn.dataset.lang;
      setLang(currentLang);
      applyLanguage();
      renderDriverAuth();
    };
  });

  document.getElementById('btn-toggle-online').onclick = () => {
    isOnline = !isOnline;
    renderOnlineToggle();
    renderPanel();
    sendDriverPresence();
    if (isOnline) pollPendingOrders();
  };
});
