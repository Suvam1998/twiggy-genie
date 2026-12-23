/** End-to-end check over HTTP with the official MCP client. Usage: BASE_URL=... npm run smoke */
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const BASE = process.env.BASE_URL ?? 'http://localhost:3000';

async function connect(profile: object) {
  const res = await fetch(`${BASE}/api/eval/token`, { method: 'POST', body: JSON.stringify(profile) });
  const { token } = await res.json();
  assert.ok(token, 'no token');
  const client = new Client({ name: 'smoke', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  }));
  await client.listTools(); // makes the client validate structured output against the schemas
  return async (name: string, args: object = {}) => {
    const r: any = await client.callTool({ name, arguments: args as Record<string, unknown> });
    return r.isError ? { error: r.content[0].text as string } : r.structuredContent;
  };
}

async function main() {
  assert.equal((await fetch(`${BASE}/mcp`, { method: 'POST' })).status, 401);

  const call = await connect({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 });
  const other = await connect({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 500 });

  const found = await call('search_restaurants', { min_spice: 3, max_price: 300 });
  const dishes = found.restaurants.flatMap((r: any) => r.matching_dishes);
  assert.ok(dishes.length);
  assert.ok(dishes.every((d: any) => d.veg_type === 'veg' && !d.allergens.includes('peanut') && d.price <= 300));
  assert.ok(!JSON.stringify(await call('get_menu', { restaurant_id: 'R001' })).includes('description'));

  const id = dishes[0].dish_id;
  assert.equal((await call('add_to_cart', { dish_id: id, quantity: 2 })).items[0].quantity, 2);
  assert.equal((await other('view_cart')).items.length, 0, 'carts leak between users');

  assert.match((await call('place_order', { confirmation_id: crypto.randomUUID() })).error, /INVALID_CONFIRMATION/);
  const stale = await call('preview_order');
  await call('add_to_cart', { dish_id: id, quantity: 3 });
  assert.match((await call('place_order', { confirmation_id: stale.confirmation_id })).error, /CART_CHANGED/);

  const preview = await call('preview_order');
  assert.match((await other('place_order', { confirmation_id: preview.confirmation_id })).error, /INVALID_CONFIRMATION/);
  const both = await Promise.all([1, 2].map(() => call('place_order', { confirmation_id: preview.confirmation_id })));
  const placed = both.filter((r) => !r.error);
  assert.equal(placed.length, 1, 'one confirmation must give exactly one order');
  assert.match((await other('track_order', { order_id: placed[0].order_id })).error, /NOT_FOUND/);
  assert.equal((await call('cancel_order', { order_id: placed[0].order_id })).status, 'CANCELLED');

  await call('add_to_cart', { dish_id: id, quantity: 50 });
  const big = await call('preview_order');
  assert.equal(big.requires_high_value_confirmation, true);
  assert.match((await call('place_order', { confirmation_id: big.confirmation_id })).error, /HIGH_VALUE/);
  assert.equal((await call('place_order', { confirmation_id: big.confirmation_id, confirm_high_value: true })).status, 'PLACED');

  console.log('Smoke test passed');
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
