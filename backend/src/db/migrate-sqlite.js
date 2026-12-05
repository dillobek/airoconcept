// One-time import from the previous SQLite database. Refuses a non-empty PostgreSQL database.
import { DatabaseSync } from 'node:sqlite';
import { initSchema, pool } from './index.js';

const source = process.env.SQLITE_SOURCE;
if (!source) throw new Error('SQLITE_SOURCE is required');
await initSchema();

const tables = [
  'users', 'leads', 'orders', 'transactions', 'stock_items',
  'purchase_requests', 'tasks', 'suggestions', 'audit_log', 'settings',
];
const sqlite = new DatabaseSync(source, { readOnly: true });
const client = await pool.connect();
try {
  await client.query('BEGIN');
  for (const table of tables) {
    const result = await client.query(`SELECT COUNT(*)::int AS count FROM ${table}`);
    if (result.rows[0].count !== 0) throw new Error(`PostgreSQL table ${table} is not empty`);
  }

  for (const table of tables) {
    const rows = sqlite.prepare(`SELECT * FROM ${table}`).all();
    for (const row of rows) {
      const columns = Object.keys(row);
      const placeholders = columns.map((_, index) => `$${index + 1}`).join(', ');
      await client.query(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${placeholders})`, Object.values(row));
    }
    if (table !== 'settings') {
      const max = await client.query(`SELECT COALESCE(MAX(id), 0)::int AS id FROM ${table}`);
      const id = max.rows[0].id;
      await client.query('SELECT setval(pg_get_serial_sequence($1, $2), $3, $4)', [table, 'id', id || 1, id > 0]);
    }
    console.log(`${table}: ${rows.length}`);
  }
  await client.query('COMMIT');
  console.log('SQLite data imported into PostgreSQL');
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
} finally {
  client.release();
  sqlite.close();
  await pool.end();
}
