const fs = require('fs');
const path = require('path');

const DATA_FILE = path.join(__dirname, 'data.json');

const DEFAULT_DATA = {
  settings: {
    telegramBotToken: process.env.TELEGRAM_BOT_TOKEN || '',
    telegramTarget: process.env.TELEGRAM_TARGET || '@spix_psychologist',
    adminPassword: null,
    psychologistOnline: true
  },
  cafes: [],
  users: [],
  drivers: [],
  orders: [],
  psychologistRequests: []
};

function readData() {
  try {
    if (!fs.existsSync(DATA_FILE)) {
      fs.writeFileSync(DATA_FILE, JSON.stringify(DEFAULT_DATA, null, 2), 'utf8');
      return JSON.parse(JSON.stringify(DEFAULT_DATA));
    }
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed.users) parsed.users = [];
    if (!parsed.drivers) parsed.drivers = [];
    if (!parsed.settings) parsed.settings = DEFAULT_DATA.settings;
    return parsed;
  } catch (err) {
    console.error('Error reading data.json:', err);
    return JSON.parse(JSON.stringify(DEFAULT_DATA));
  }
}

function writeData(data) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2), 'utf8');
}

module.exports = { readData, writeData };
