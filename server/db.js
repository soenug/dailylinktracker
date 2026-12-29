import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

pg.types.setTypeParser(20, (value) => Number(value));

const schema = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), 'schema.sql'), 'utf8');

const localUrl = (url) => /^(postgres(?:ql)?:\/\/)?(?:[^@]+@)?(?:localhost|127\.0\.0\.1)(?::|\/|$)/iu.test(url);

function wrapPg(pool) {
  return {
    query: (text, params) => pool.query(text, params),
    exec: (text) => pool.query(text),
    async transaction(callback) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await callback(client);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        try { await client.query('ROLLBACK'); } catch { /* connection may already be closed */ }
        throw error;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

function wrapPglite(db) {
  return {
    query: (text, params) => db.query(text, params),
    exec: (text) => db.exec(text),
    transaction: (callback) => db.transaction((tx) => callback(tx)),
    close: () => db.close(),
  };
}

export async function connectDb({ url, dataDir } = {}) {
  if (url) {
    const pool = new pg.Pool({
      connectionString: url,
      ssl: localUrl(url) ? undefined : { rejectUnauthorized: false },
      max: 10,
    });
    const db = wrapPg(pool);
    await db.query('SELECT 1');
    return db;
  }
  const { PGlite } = await import('@electric-sql/pglite');
  const db = wrapPglite(dataDir ? new PGlite(dataDir) : new PGlite());
  await db.query('SELECT 1');
  return db;
}

export async function migrate(db) {
  await db.exec(schema);
}
