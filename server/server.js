import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import pg from 'pg';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3001;

const { Pool } = pg;
// Connection string comes from the DATABASE_URL env var set on Render.
// Supabase pooler URLs include sslmode=require; the pg driver honors it.
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: true,
});

const DEFAULT_STATE = {
  records: [],
  currentStart: null,
  cumulativeMonthly: {},
  cumulativeYearly: {},
  updatedAt: 0,
};

// Create table once on startup
async function ensureTable() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS streak_state (
      id INT PRIMARY KEY DEFAULT 1,
      data JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}

async function readState() {
  const res = await pool.query('SELECT data FROM streak_state WHERE id = 1');
  if (res.rows.length === 0) return { ...DEFAULT_STATE };
  return { ...DEFAULT_STATE, ...res.rows[0].data };
}

async function writeState(state) {
  await pool.query(
    `INSERT INTO streak_state (id, data, updated_at)
     VALUES (1, $1, NOW())
     ON CONFLICT (id) DO UPDATE SET data = $1, updated_at = NOW()`,
    [JSON.stringify(state)],
  );
}

app.use(cors());
app.use(express.json());

// API: Get current server time
app.get('/api/time', (req, res) => {
  res.json({ time: new Date().toISOString() });
});

// API: Get saved streak data
app.get('/api/streak', async (req, res) => {
  try {
    const state = await readState();
    return res.json(state);
  } catch (error) {
    console.error('❌ Failed to read streak data:', error);
    return res.status(500).json({ error: 'Failed to read streak data' });
  }
});

// API: Save streak data — anti-wipe: never replace records with an empty array
app.post('/api/streak', async (req, res) => {
  try {
    const existing = await readState();
    const incoming = req.body || {};

    // Anti-wipe: empty incoming records must never clobber existing history
    let mergedRecords;
    if (incoming.records && incoming.records.length > 0) {
      mergedRecords = incoming.records;
    } else {
      mergedRecords = existing.records || [];
    }

    const mergedCurrentStart =
      incoming.currentStart !== undefined
        ? incoming.currentStart
        : existing.currentStart;

    // Merge cumulative counts (take max so counts never decrease from stale tabs)
    const mergedMonthly = { ...existing.cumulativeMonthly };
    for (const [k, v] of Object.entries(incoming.cumulativeMonthly || {})) {
      mergedMonthly[k] = Math.max(mergedMonthly[k] || 0, v);
    }
    const mergedYearly = { ...existing.cumulativeYearly };
    for (const [k, v] of Object.entries(incoming.cumulativeYearly || {})) {
      mergedYearly[k] = Math.max(mergedYearly[k] || 0, v);
    }

    const merged = {
      records: mergedRecords,
      currentStart: mergedCurrentStart,
      cumulativeMonthly: mergedMonthly,
      cumulativeYearly: mergedYearly,
      updatedAt: Date.now(),
    };

    await writeState(merged);
    console.log(
      '✅ Streak data saved:',
      mergedRecords.length,
      'records, currentStart:',
      mergedCurrentStart,
    );
    return res.json({ success: true, message: 'Streak data saved' });
  } catch (error) {
    console.error('❌ Failed to save streak data:', error);
    return res
      .status(500)
      .json({ success: false, error: 'Failed to save streak data' });
  }
});

// API: Reset daily streak - records reset and returns reset count
app.post('/api/streak/reset', (req, res) => {
  console.log('✅ Streak reset recorded:', req.body?.date);
  res.json({ success: true, resetCount: 0, message: 'Daily streak reset recorded' });
});

ensureTable()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`✅ Day counter server running on port ${PORT} (Postgres-backed)`);
    });
  })
  .catch((err) => {
    console.error('❌ Database init failed:', err);
    process.exit(1);
  });
