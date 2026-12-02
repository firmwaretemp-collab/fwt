const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const pool = process.env.DATABASE_URL
  ? new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.DATABASE_SSL === '1' ? { rejectUnauthorized: false } : false,
    })
  : new Pool({
      host: process.env.PGHOST || 'localhost',
      port: parseInt(process.env.PGPORT, 10) || 5432,
      database: process.env.PGDATABASE || 'firmware_custom',
      user: process.env.PGUSER || 'postgres',
      password: process.env.PGPASSWORD || '',
    });

const schemaPath = path.join(__dirname, '..', '..', 'database', 'schema.sql');
const sql = fs.readFileSync(schemaPath, 'utf8');

(async () => {
  try {
    await pool.query(sql);
  } catch (err) {
    console.error('Schema application failed:', err.message);
    await pool.end();
    process.exit(1);
  }
  console.log('SCHEMA APPLIED OK');
  await pool.end();
})().catch((err) => {
  console.error('FATAL:', err.message);
  process.exit(1);
});