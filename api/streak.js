import { Pool } from "pg";

// Cache the pool across serverless invocations (module scope)
let pool;
function getPool() {
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: true,
      max: 1,
    });
  }
  return pool;
}

const DEFAULT_STATE = {
  records: [],
  currentStart: null,
  cumulativeMonthly: {},
  cumulativeYearly: {},
  updatedAt: 0,
};

async function readState(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS streak_state (
      id INT PRIMARY KEY DEFAULT 1,
      data JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  const res = await pool.query("SELECT data FROM streak_state WHERE id = 1");
  if (res.rows.length === 0) return { ...DEFAULT_STATE };
  return { ...DEFAULT_STATE, ...res.rows[0].data };
}

async function writeState(pool, state) {
  await pool.query(
    `INSERT INTO streak_state (id, data, updated_at)
     VALUES (1, $1, NOW())
     ON CONFLICT (id) DO UPDATE SET data = $1, updated_at = NOW()`,
    [JSON.stringify(state)],
  );
}

export default async function handler(req, res) {
  try {
    const pool = getPool();

    if (req.method === "GET") {
      const state = await readState(pool);
      return res.status(200).json(state);
    }

    if (req.method === "POST") {
      const existing = await readState(pool);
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

      await writeState(pool, merged);
      return res.status(200).json({ success: true, message: "Streak data saved" });
    }

    return res.status(405).json({ error: "Method not allowed" });
  } catch (error) {
    console.error("❌ streak handler error:", error);
    return res.status(500).json({ error: "Database error" });
  }
}
