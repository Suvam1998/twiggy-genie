import { readFileSync } from 'node:fs';
import { pool } from '../lib/db';

const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

async function main() {
  const db = pool();
  await db.query(read('db/schema.sql'));
  await db.query(
    `INSERT INTO restaurants SELECT * FROM jsonb_populate_recordset(null::restaurants, $1) ON CONFLICT (id) DO NOTHING`,
    [read('data/restaurants.json')]);
  // allergens arrives as a JSON array; populate_recordset converts it to text[].
  await db.query(
    `INSERT INTO dishes SELECT * FROM jsonb_populate_recordset(null::dishes, $1) ON CONFLICT (id) DO NOTHING`,
    [read('data/dishes.json')]);
  const { rows } = await db.query('SELECT (SELECT count(*) FROM restaurants) r, (SELECT count(*) FROM dishes) d');
  console.log(`Seeded ${rows[0].r} restaurants, ${rows[0].d} dishes`);
  await db.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
