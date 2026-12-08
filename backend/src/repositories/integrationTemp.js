const pool = require('../config/db');

const ensureTable = async () => {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS integration_secrets (
      name TEXT PRIMARY KEY,
      ciphertext TEXT NOT NULL,
      iv TEXT NOT NULL,
      auth_tag TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
};

const get = async (name) => {
  const { rows } = await pool.query(
    'SELECT ciphertext, iv, auth_tag FROM integration_secrets WHERE name = $1',
    [name]
  );
  return rows[0] || null;
};

const upsert = async (name, { ciphertext, iv, authTag }) => {
  await pool.query(
    `INSERT INTO integration_secrets (name, ciphertext, iv, auth_tag)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (name) DO UPDATE
       SET ciphertext = EXCLUDED.ciphertext,
           iv = EXCLUDED.iv,
           auth_tag = EXCLUDED.auth_tag,
           updated_at = NOW()`,
    [name, ciphertext, iv, authTag]
  );
};

<<<<<<< HEAD
module.exports = { ensureTable, get, upsert };
=======
module.exports = { ensureTable, get, upsert };
>>>>>>> 122e67e (gate and gant chart optimize)
