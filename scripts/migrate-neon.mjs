#!/usr/bin/env node
import pg from 'pg';
import fs from 'fs';

const dbUrl = process.env.DATABASE_URL;
if (!dbUrl) {
  console.error('DATABASE_URL is required');
  process.exit(1);
}

const client = new pg.Client(dbUrl);

async function main() {
  await client.connect();
  console.log('Connected to PostgreSQL!');

  const m1 = fs.readFileSync('packages/database/prisma/migrations/20261204222738_init/migration.sql', 'utf8');
  console.log('Running migration 1 (init)...');
  await client.query(m1);
  console.log('Migration 1 OK');

  const m2 = fs.readFileSync('packages/database/prisma/migrations/20261204230723_changed_file_repo_cascade/migration.sql', 'utf8');
  console.log('Running migration 2 (cascade)...');
  await client.query(m2);
  console.log('Migration 2 OK');

  const res = await client.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public'");
  console.log('Tables in database:', res.rows.map(r => r.table_name).join(', '));
  await client.end();
  console.log('Done!');
}

main().catch(e => {
  console.error('Error:', e);
  process.exit(1);
});