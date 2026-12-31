// One set of SQL for two databases: PostgreSQL when DATABASE_URL is set, otherwise PGlite, which is
// PostgreSQL inside this process and keeps its files in DATA_DIR.

const SCHEMA = `
create table if not exists invoices (
  id text primary key,
  reference text unique,
  title text not null,
  base_units bigint not null,
  amount_units bigint not null,
  created_at bigint not null,
  expires_at bigint not null,
  released boolean not null default false,
  paid_tx text unique,
  paid_from text,
  paid_at bigint,
  handled_at bigint
);
create unique index if not exists invoices_waiting_amount on invoices (amount_units) where paid_tx is null and not released;
create table if not exists received (
  txid text primary key,
  from_address text not null,
  units bigint not null,
  at bigint not null,
  invoice_id text references invoices (id),
  note text,
  closed boolean not null default false
);
create table if not exists payouts (
  id text primary key,
  name text not null,
  address text not null,
  units bigint not null,
  created_at bigint not null,
  marked_sent_at bigint,
  cancelled_at bigint,
  paid_tx text unique,
  paid_at bigint
);
create unique index if not exists payouts_waiting on payouts (address, units) where paid_tx is null and cancelled_at is null;
create table if not exists cursors (name text primary key, at bigint not null);
alter table invoices add column if not exists tried_at bigint;
alter table invoices add column if not exists claimed_until bigint;
alter table invoices add column if not exists network text;
alter table invoices add column if not exists pay_to text;
alter table received add column if not exists network text;
alter table received add column if not exists to_address text;
alter table payouts add column if not exists network text;
`

export async function openDatabase({ databaseUrl, dataDir, demo }) {
  const db = databaseUrl && !demo ? await openPostgres(databaseUrl) : await openPglite(demo ? null : dataDir)
  await db.script(SCHEMA)
  return db
}

async function openPostgres(connectionString) {
  const { default: pg } = await import('pg')
  const pool = new pg.Pool({ connectionString, max: 5 })
  pool.on('error', (error) => console.error('Database connection lost:', error.message))
  return {
    kind: 'postgres',
    query: async (sql, values = []) => (await pool.query(sql, values)).rows,
    // The lock lets a second copy of the app wait, when both start at the same moment. Several statements in one query are one transaction.
    script: (sql) => pool.query(`select pg_advisory_xact_lock(7412058);
${sql}`),
    async transaction(work) {
      const client = await pool.connect()
      try {
        await client.query('begin')
        const result = await work(async (sql, values = []) => (await client.query(sql, values)).rows)
        await client.query('commit')
        return result
      } catch (error) {
        await client.query('rollback').catch(() => {})
        throw error
      } finally {
        client.release()
      }
    },
    close: () => pool.end(),
  }
}

async function openPglite(dataDir) {
  const { PGlite } = await import('@electric-sql/pglite')
  const unlock = dataDir ? await (await import('./lock.js')).lockFolder(dataDir) : () => {}
  const lite = await PGlite.create(dataDir ? `${dataDir}/pglite` : undefined).catch((error) => {
    unlock()
    throw error
  })
  return {
    kind: 'pglite',
    query: async (sql, values = []) => (await lite.query(sql, values)).rows,
    script: (sql) => lite.exec(sql),
    transaction: (work) => lite.transaction((tx) => work(async (sql, values = []) => (await tx.query(sql, values)).rows)),
    close: () => lite.close().finally(unlock),
  }
}

export const isDuplicate = (error) => error?.code === '23505'
