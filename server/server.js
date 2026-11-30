import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3001;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', 'data');
const DATA_FILE = path.join(DATA_DIR, 'streak-data.json');

app.use(cors());
app.use(express.json());

// API: Get current server time
app.get('/api/time', (req, res) => {
  res.json({ time: new Date().toISOString() });
});

// API: Get saved streak data
app.get('/api/streak', (req, res) => {
  try {
    if (fs.existsSync(DATA_FILE)) {
      const raw = fs.readFileSync(DATA_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      return res.json(parsed);
    }
    return res.json({ records: [], currentStart: null, cumulativeMonthly: {}, cumulativeYearly: {} });
  } catch (error) {
    console.error('❌ Failed to read streak data:', error);
    return res.status(500).json({ error: 'Failed to read streak data' });
  }
});

// API: Save streak data — anti-wipe: never clobber existing records with empty frontend state
app.post('/api/streak', (req, res) => {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }

    // Read existing data
    let existing = {
      records: [],
      currentStart: null,
      cumulativeMonthly: {},
      cumulativeYearly: {},
      updatedAt: 0,
    };
    if (fs.existsSync(DATA_FILE)) {
      try {
        existing = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
      } catch {}
    }

    const incoming = req.body || {};

    // Anti-wipe: never replace records with an empty array.
    // A mount-race or stale-tab POST sends records: [] — we must not wipe server history.
    // Only replace records when frontend explicitly sends non-empty records.
    let mergedRecords;
    if (incoming.records && incoming.records.length > 0) {
      mergedRecords = incoming.records;
    } else {
      mergedRecords = existing.records || [];
    }

    // Update currentStart from incoming (live streak state)
    const mergedCurrentStart =
      incoming.currentStart !== undefined ? incoming.currentStart : existing.currentStart;

    // Merge cumulative counts (take max so counts never decrease from stale frontend data)
    const mergedMonthly = { ...existing.cumulativeMonthly };
    const mergedYearly = { ...existing.cumulativeYearly };
    Object.entries(incoming.cumulativeMonthly || {}).forEach(([k, v]) => {
      mergedMonthly[k] = Math.max(mergedMonthly[k] || 0, v);
    });
    Object.entries(incoming.cumulativeYearly || {}).forEach(([k, v]) => {
      mergedYearly[k] = Math.max(mergedYearly[k] || 0, v);
    });

    const merged = {
      records: mergedRecords,
      currentStart: mergedCurrentStart,
      cumulativeMonthly: mergedMonthly,
      cumulativeYearly: mergedYearly,
      updatedAt: Date.now(),
    };

    fs.writeFileSync(DATA_FILE, JSON.stringify(merged, null, 2));
    console.log(
      '✅ Streak data saved:',
      mergedRecords.length,
      'records, currentStart:',
      mergedCurrentStart,
    );
    return res.json({ success: true, message: 'Streak data saved' });
  } catch (error) {
    console.error('❌ Failed to save streak data:', error);
    return res.status(500).json({ success: false, error: 'Failed to save streak data' });
  }
});

// API: Reset daily streak - records reset and returns reset count
app.post('/api/streak/reset', (req, res) => {
  console.log('✅ Streak reset recorded:', req.body?.date);
  res.json({ success: true, resetCount: 0, message: 'Daily streak reset recorded' });
});

app.listen(PORT, () => {
  console.log(`✅ Day counter server running on port ${PORT}`);
});
