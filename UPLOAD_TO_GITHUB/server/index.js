const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const cors = require('cors');
const path = require('path');
const https = require('https');
const { readData, writeData } = require('./db');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

app.use(cors());
app.use(express.json({ limit: '5mb' }));

// Serve static apps cleanly
app.use('/shared', express.static(path.join(__dirname, '..', 'public', 'shared')));
app.use('/driver', express.static(path.join(__dirname, '..', 'public', 'driver')));
app.use('/admin', express.static(path.join(__dirname, '..', 'public', 'admin')));
app.use('/', express.static(path.join(__dirname, '..', 'public', 'client')));

const clients = new Set();
const onlineDrivers = new Map(); // driverId -> { id, lat, lng, name, car }

function broadcastOnlineDrivers() {
  broadcast({ type: 'online_drivers', payload: Array.from(onlineDrivers.values()) }, 'client');
}

wss.on('connection', (ws) => {
  const clientInfo = { ws, role: 'unknown', driverId: null };
  clients.add(clientInfo);

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'register') {
        clientInfo.role = msg.role || 'client';
        if (clientInfo.role === 'client') {
          ws.send(JSON.stringify({ type: 'online_drivers', payload: Array.from(onlineDrivers.values()) }));
        }
      }
      if (msg.type === 'driver_presence') {
        const d = msg.payload;
        if (d && d.id) {
          clientInfo.driverId = d.id;
          if (d.online) {
            onlineDrivers.set(d.id, { id: d.id, lat: d.lat, lng: d.lng, name: d.name, car: d.car });
          } else {
            onlineDrivers.delete(d.id);
          }
          broadcastOnlineDrivers();
        }
      }
      if (msg.type === 'driver_location') {
        broadcast({ type: 'driver_location', payload: msg.payload }, 'client');
      }
    } catch (e) {
      // ignore
    }
  });

  ws.on('close', () => {
    if (clientInfo.driverId) {
      onlineDrivers.delete(clientInfo.driverId);
      broadcastOnlineDrivers();
    }
    clients.delete(clientInfo);
  });
});

function broadcast(data, targetRole = null) {
  const payload = JSON.stringify(data);
  for (const c of clients) {
    if (c.ws.readyState === WebSocket.OPEN) {
      if (!targetRole || c.role === targetRole || c.role === 'admin') {
        c.ws.send(payload);
      }
    }
  }
}

function sendTelegramMessage(botToken, chatId, text) {
  return new Promise((resolve) => {
    if (!botToken || !chatId) {
      return resolve({ ok: false, reason: 'not_configured' });
    }
    const postData = JSON.stringify({
      chat_id: chatId,
      text,
      parse_mode: 'HTML'
    });
    const req = https.request(
      {
        hostname: 'api.telegram.org',
        path: `/bot${botToken}/sendMessage`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(postData)
        }
      },
      (res) => {
        let body = '';
        res.on('data', (chunk) => (body += chunk));
        res.on('end', () => {
          try {
            const parsed = JSON.parse(body);
            resolve({ ok: Boolean(parsed.ok), response: parsed });
          } catch {
            resolve({ ok: false, reason: 'parse_error' });
          }
        });
      }
    );
    req.on('error', (err) => resolve({ ok: false, reason: err.message }));
    req.write(postData);
    req.end();
  });
}

// ==================== USER & DRIVER REGISTRATION ====================
app.post('/api/users/register', (req, res) => {
  const { name, phone } = req.body;
  if (!name || !phone) {
    return res.status(400).json({ error: 'Name and phone are required' });
  }
  const data = readData();
  let user = data.users.find((u) => u.phone === phone.trim());
  if (!user) {
    user = {
      id: 'USR-' + Date.now(),
      name: name.trim(),
      phone: phone.trim(),
      createdAt: new Date().toISOString()
    };
    data.users.push(user);
  } else {
    user.name = name.trim();
  }
  writeData(data);
  res.json(user);
});

const CAR_TARIFF_MAP = {
  'Chevrolet Matiz': 'econom',
  'Chevrolet Spark': 'econom',
  'Chevrolet Nexia': 'econom',
  'Chevrolet Damas': 'econom',
  'Chevrolet Cobalt': 'comfort',
  'Chevrolet Lacetti / Gentra': 'comfort',
  'Chevrolet Onix': 'comfort',
  'Chevrolet Tracker': 'comfort',
  'Chevrolet Malibu': 'business',
  'Chevrolet Monza': 'business',
  'Kia K5 / K8': 'business',
  'BYD Song / Han': 'business',
  'Chevrolet Captiva': 'xl',
  'Chevrolet Orlando': 'xl',
  'Kia Carnival': 'xl',
  'Kuryer (Skuter / Velosiped)': 'courier'
};

app.post('/api/drivers/register', (req, res) => {
  const { firstName, lastName, age, phone, car, plate } = req.body;
  const fullName = [firstName, lastName].filter(Boolean).join(' ').trim() || (req.body.name || '').trim();
  if (!fullName || !phone || !car || !plate) {
    return res.status(400).json({ error: 'All driver fields are required' });
  }
  const assignedTariff = CAR_TARIFF_MAP[car] || 'econom';
  const data = readData();
  let driver = data.drivers.find((d) => d.phone === phone.trim());
  if (!driver) {
    driver = {
      id: 'DRV-' + Date.now(),
      firstName: (firstName || fullName.split(' ')[0]).trim(),
      lastName: (lastName || fullName.split(' ').slice(1).join(' ')).trim(),
      name: fullName,
      age: Number(age) || 22,
      phone: phone.trim(),
      car: `${car.trim()} • ${plate.trim()}`,
      carModel: car.trim(),
      plate: plate.trim(),
      tariff: assignedTariff,
      ratings: [],
      rating: null,
      completedTrips: 0,
      earnings: 0,
      createdAt: new Date().toISOString()
    };
    data.drivers.push(driver);
  } else {
    driver.firstName = (firstName || fullName.split(' ')[0]).trim();
    driver.lastName = (lastName || fullName.split(' ').slice(1).join(' ')).trim();
    driver.name = fullName;
    driver.age = Number(age) || driver.age || 22;
    driver.car = `${car.trim()} • ${plate.trim()}`;
    driver.carModel = car.trim();
    driver.plate = plate.trim();
    driver.tariff = assignedTariff;
  }
  writeData(data);
  res.json(driver);
});

app.get('/api/drivers/:id', (req, res) => {
  const data = readData();
  const driver = data.drivers.find((d) => d.id === req.params.id);
  if (!driver) return res.status(404).json({ error: 'Driver not found' });
  res.json(driver);
});

// ==================== ADMIN PASSWORD AUTH ====================
app.get('/api/admin/auth-status', (req, res) => {
  const data = readData();
  res.json({ hasPassword: Boolean(data.settings.adminPassword) });
});

app.post('/api/admin/set-password', (req, res) => {
  const { password } = req.body;
  if (!password || password.length < 4) {
    return res.status(400).json({ error: 'Parol kamida 4 ta belgidan iborat bo‘lishi kerak' });
  }
  const data = readData();
  if (data.settings.adminPassword) {
    return res.status(403).json({ error: 'Parol allaqachon o‘rnatilgan' });
  }
  data.settings.adminPassword = password;
  writeData(data);
  res.json({ ok: true });
});

app.post('/api/admin/login', (req, res) => {
  const { password } = req.body;
  const data = readData();
  if (!data.settings.adminPassword) {
    return res.status(400).json({ error: 'Parol hali o‘rnatilmagan' });
  }
  if (password === data.settings.adminPassword) {
    return res.json({ ok: true });
  }
  res.status(401).json({ error: 'Noto‘g‘ri parol!' });
});

// ==================== CAFES & MENU API ====================
app.get('/api/cafes', (req, res) => {
  const data = readData();
  res.json(data.cafes);
});

app.post('/api/cafes', (req, res) => {
  const data = readData();
  const { name, cuisine, deliveryTime, address, lat, lng, image } = req.body;
  if (!name) return res.status(400).json({ error: 'Cafe name is required' });

  const newCafe = {
    id: 'cafe-' + Date.now(),
    name,
    cuisine: typeof cuisine === 'object' ? cuisine : { uz: cuisine || 'Milliy va Fast Food', ru: cuisine || 'Национальная и Фастфуд', en: cuisine || 'Local & Fast Food' },
    rating: 5.0,
    deliveryTime: deliveryTime || '25-35',
    address: address || 'Toshkent markazi',
    lat: Number(lat) || 41.3111 + (Math.random() - 0.5) * 0.02,
    lng: Number(lng) || 69.2797 + (Math.random() - 0.5) * 0.02,
    image: image || '🍽️',
    isOpen: true,
    menu: []
  };

  data.cafes.push(newCafe);
  writeData(data);
  broadcast({ type: 'cafes_updated', payload: data.cafes });
  res.status(201).json(newCafe);
});

app.delete('/api/cafes/:id', (req, res) => {
  const data = readData();
  data.cafes = data.cafes.filter((c) => c.id !== req.params.id);
  writeData(data);
  broadcast({ type: 'cafes_updated', payload: data.cafes });
  res.json({ ok: true });
});

app.post('/api/cafes/:id/menu', (req, res) => {
  const data = readData();
  const cafe = data.cafes.find((c) => c.id === req.params.id);
  if (!cafe) return res.status(404).json({ error: 'Cafe not found' });

  const { name, description, price, category, emoji } = req.body;
  if (!name || !price) return res.status(400).json({ error: 'Dish name and price are required' });

  const newItem = {
    id: 'm-' + Date.now(),
    name: typeof name === 'object' ? name : { uz: name, ru: name, en: name },
    description: typeof description === 'object' ? description : { uz: description || '', ru: description || '', en: description || '' },
    price: Number(price),
    category: typeof category === 'object' ? category : { uz: category || 'Taomlar', ru: category || 'Блюда', en: category || 'Dishes' },
    emoji: emoji || '🍲'
  };

  cafe.menu.push(newItem);
  writeData(data);
  broadcast({ type: 'cafes_updated', payload: data.cafes });
  res.status(201).json(newItem);
});

app.delete('/api/cafes/:cafeId/menu/:itemId', (req, res) => {
  const data = readData();
  const cafe = data.cafes.find((c) => c.id === req.params.cafeId);
  if (!cafe) return res.status(404).json({ error: 'Cafe not found' });
  cafe.menu = cafe.menu.filter((m) => m.id !== req.params.itemId);
  writeData(data);
  broadcast({ type: 'cafes_updated', payload: data.cafes });
  res.json({ ok: true });
});

// ==================== ORDERS API ====================
app.get('/api/orders', (req, res) => {
  const data = readData();
  res.json(data.orders);
});

app.post('/api/orders', (req, res) => {
  const data = readData();
  const order = {
    id: 'ORD-' + Math.floor(100000 + Math.random() * 900000),
    ...req.body,
    status: 'searching',
    declinedBy: [],
    driver: null,
    rated: false,
    createdAt: new Date().toISOString()
  };
  data.orders.unshift(order);
  writeData(data);

  broadcast({ type: 'new_order', payload: order }, 'driver');
  broadcast({ type: 'orders_updated', payload: data.orders }, 'admin');
  res.status(201).json(order);
});

app.post('/api/orders/:id/accept', (req, res) => {
  const data = readData();
  const order = data.orders.find((o) => o.id === req.params.id);
  if (!order) return res.status(404).json({ error: 'Order not found' });
  if (order.status !== 'searching') {
    return res.status(409).json({ error: 'Order already taken or cancelled' });
  }

  order.status = 'accepted';
  order.driver = req.body.driver;
  order.acceptedAt = new Date().toISOString();
  writeData(data);

  broadcast({ type: 'order_updated', payload: order });
  res.json(order);
});

app.post('/api/orders/:id/decline', (req, res) => {
  const data = readData();
  const order = data.orders.find((o) => o.id === req.params.id);
  if (!order) return res.status(404).json({ error: 'Order not found' });

  const driverId = req.body.driverId || 'driver-1';
  if (!order.declinedBy) order.declinedBy = [];
  if (!order.declinedBy.includes(driverId)) {
    order.declinedBy.push(driverId);
  }
  writeData(data);
  broadcast({ type: 'order_declined', payload: { orderId: order.id, driverId } });
  res.json(order);
});

app.post('/api/orders/:id/status', (req, res) => {
  const data = readData();
  const order = data.orders.find((o) => o.id === req.params.id);
  if (!order) return res.status(404).json({ error: 'Order not found' });

  order.status = req.body.status;
  if (req.body.status === 'completed' && order.driver && order.driver.id) {
    const drv = data.drivers.find((d) => d.id === order.driver.id);
    if (drv) {
      drv.completedTrips = (drv.completedTrips || 0) + 1;
      drv.earnings = (drv.earnings || 0) + Number(order.price || 0);
    }
  }
  writeData(data);
  broadcast({ type: 'order_updated', payload: order });
  res.json(order);
});

app.post('/api/orders/:id/rate', (req, res) => {
  const { stars } = req.body;
  const val = Number(stars);
  if (!val || val < 1 || val > 5) {
    return res.status(400).json({ error: 'Invalid rating' });
  }
  const data = readData();
  const order = data.orders.find((o) => o.id === req.params.id);
  if (!order) return res.status(404).json({ error: 'Order not found' });
  order.rated = true;
  order.ratingGiven = val;

  let updatedDriver = null;
  if (order.driver && order.driver.id) {
    const drv = data.drivers.find((d) => d.id === order.driver.id);
    if (drv) {
      if (!drv.ratings) drv.ratings = [];
      drv.ratings.push(val);
      const avg = drv.ratings.reduce((a, b) => a + b, 0) / drv.ratings.length;
      drv.rating = Number(avg.toFixed(2));
      updatedDriver = drv;
    }
  }
  writeData(data);
  broadcast({ type: 'driver_rated', payload: { driver: updatedDriver, orderId: order.id } }, 'driver');
  res.json({ ok: true, driver: updatedDriver });
});

// ==================== PSYCHOLOGIST API ====================
app.get('/api/psychologist', (req, res) => {
  const data = readData();
  res.json(data.psychologistRequests);
});

app.post('/api/psychologist', async (req, res) => {
  const { gender, firstName, lastName, phone, note, lang } = req.body;
  if (!gender || !firstName || !lastName || !phone) {
    return res.status(400).json({ error: 'All mandatory fields are required' });
  }

  const data = readData();
  const entry = {
    id: 'PSY-' + Date.now(),
    gender,
    firstName: firstName.trim(),
    lastName: lastName.trim(),
    phone: phone.trim(),
    note: (note || '').trim(),
    lang: lang || 'uz',
    createdAt: new Date().toISOString()
  };

  const genderLabel = gender === 'male' ? 'Erkak / Мужчина / Male' : 'Ayol / Женщина / Female';
  const telegramMessage = [
    '🧠 <b>Spix Taxi — Psixolog qabuliga yangi ariza!</b>',
    '',
    `👤 <b>Ism Familiya:</b> ${entry.firstName} ${entry.lastName}`,
    `⚧ <b>Jinsi:</b> ${genderLabel}`,
    `📞 <b>Telefon:</b> ${entry.phone}`,
    entry.note ? `📝 <b>Izoh:</b> ${entry.note}` : '',
    `🌐 <b>Til:</b> ${entry.lang.toUpperCase()}`,
    `🕒 <b>Vaqt:</b> ${new Date().toLocaleString()}`
  ]
    .filter(Boolean)
    .join('\n');

  const tgResult = await sendTelegramMessage(
    data.settings.telegramBotToken,
    data.settings.telegramTarget,
    telegramMessage
  );

  entry.telegramSent = tgResult.ok;
  data.psychologistRequests.unshift(entry);
  writeData(data);

  broadcast({ type: 'psychologist_new', payload: entry }, 'admin');

  const cleanUsername = (data.settings.telegramTarget || '').replace(/^@/, '');
  const deepLinkText = encodeURIComponent(
    `Assalomu alaykum! Pixel Taxi Psixolog bo'limidan ro'yxatdan o'tdim:\n` +
      `Ism: ${entry.firstName} ${entry.lastName}\n` +
      `Jins: ${genderLabel}\n` +
      `Telefon: ${entry.phone}` +
      (entry.note ? `\nIzoh: ${entry.note}` : '')
  );

  res.status(201).json({
    entry,
    telegramSent: tgResult.ok,
    telegramTarget: data.settings.telegramTarget,
    telegramDeepLink: cleanUsername ? `https://t.me/${cleanUsername}?text=${deepLinkText}` : null
  });
});

// ==================== SETTINGS API ====================
app.get('/api/settings', (req, res) => {
  const data = readData();
  res.json({
    telegramTarget: data.settings.telegramTarget,
    hasBotToken: Boolean(data.settings.telegramBotToken),
    psychologistOnline: data.settings.psychologistOnline !== false
  });
});

app.post('/api/settings', (req, res) => {
  const data = readData();
  if (typeof req.body.telegramTarget === 'string') {
    data.settings.telegramTarget = req.body.telegramTarget.trim();
  }
  if (typeof req.body.telegramBotToken === 'string' && req.body.telegramBotToken.trim() !== '') {
    data.settings.telegramBotToken = req.body.telegramBotToken.trim();
  }
  if (typeof req.body.psychologistOnline === 'boolean') {
    data.settings.psychologistOnline = req.body.psychologistOnline;
    broadcast({ type: 'psychologist_status', payload: { online: data.settings.psychologistOnline } }, 'client');
  }
  writeData(data);
  res.json({
    ok: true,
    telegramTarget: data.settings.telegramTarget,
    hasBotToken: Boolean(data.settings.telegramBotToken),
    psychologistOnline: data.settings.psychologistOnline !== false
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Spix Taxi server running on http://localhost:${PORT}`);
});
