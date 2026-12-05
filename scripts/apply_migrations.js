const pg = require('pg');
const fs = require('fs');
const path = require('path');

const dbUrl = 'postgresql://neondb_owner:npg_9jgZFiUG8XhW@ep-flat-block-bclmq0ue-pooler.c-16.us-east-1.aws.neon.tech/neondb?channel_binding=require&sslmode=require';

async function applyMigrations() {
  const client = new pg.Client(dbUrl);
  try {
    await client.connect();
    console.log('Connected to Neon!');

    const m1 = fs.readFileSync(path.join(__dirname, '../packages/database/prisma/migrations/20261204222738_init/migration.sql'), 'utf8');
    await client.query(m1);
    console.log('Migration 1 applied (init)');

    const m2 = fs.readFileSync(path.join(__dirname, '../packages/database/prisma/migrations/20261204230723_changed_file_repo_cascade/migration.sql'), 'utf8');
    await client.query(m2);
    console.log('Migration 2 applied (cascade)');

    const res = await client.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public'");
    console.log('Tables:', res.rows.map(r => r.table_name).join(', '));
    console.log('Schema setup complete!');
  } catch(e) {
    console.error('Error:', e.message);
    process.exit(1);
  } finally {
    await client.end();
  }
}

applyMigrations();