import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AsyncLocalStorage } from 'node:async_hooks';
import pg from 'pg';
import { config } from '../core/config.js';

const { Pool, types } = pg;
types.setTypeParser(20, Number); // Monetary BIGINT values stay numeric in API responses.

if (!config.databaseUrl) throw new Error('DATABASE_URL is required');
export const pool = new Pool({ connectionString: config.databaseUrl, max: 10, connectionTimeoutMillis: 5000 });
pool.on('error', (error) => console.error('[postgres] idle client error', error));
const transaction = new AsyncLocalStorage();

function placeholders(sql) {
  let index = 0;
  return sql.replace(/\?/g, () => `$${++index}`);
}

async function query(sql, params = []) {
  return (transaction.getStore() || pool).query(placeholders(sql), params);
}

export async function initSchema() {
  const schema = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'schema.sql'), 'utf8');
  await pool.query(schema);
}

export async function all(sql, ...params) { return (await query(sql, params)).rows; }
export async function get(sql, ...params) { return (await query(sql, params)).rows[0] || null; }
export async function run(sql, ...params) {
  const insert = /^\s*INSERT\s+INTO\s+(\w+)/i.exec(sql);
  const returnsId = insert && insert[1].toLowerCase() !== 'settings' && !/\bRETURNING\b/i.test(sql);
  const result = await query(returnsId ? `${sql} RETURNING id` : sql, params);
  return { id: result.rows[0]?.id ?? null, changes: result.rowCount };
}

export async function tx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const value = await transaction.run(client, fn);
    await client.query('COMMIT');
    return value;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export const nowIso = () => new Date().toISOString();
export async function getSetting(key, fallback = null) {
  const row = await get('SELECT value FROM settings WHERE key = ?', key);
  return row ? row.value : fallback;
}
