/**
 * Tests the confirmation gates over HTTP. Start the app with
 * LLM_BASE_URL=http://localhost:4010 LLM_API_KEY=mock, then run `npm run agent-test`.
 */
import assert from 'node:assert/strict';
import { startMockLlm } from './mock-llm';

const BASE = process.env.BASE_URL ?? 'http://localhost:3000';

async function main() {
  const mock = startMockLlm(4010);
  const res = await fetch(`${BASE}/api/eval/token`, { method: 'POST', body: JSON.stringify({ diet: 'veg', allergens: ['peanut'], city: 'Pune' }) });
  const { token } = await res.json();
  const say = async (message: string) => {
    const r = await fetch(`${BASE}/api/chat`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ message }) });
    const events: any[] = (await r.text()).split('\n\n').filter(Boolean).map((l) => JSON.parse(l.slice(6)));
    assert.ok(!events.some((e) => e.type === 'error'), JSON.stringify(events));
    return {
      preview: events.find((e) => e.type === 'preview')?.preview,
      order: events.find((e) => e.type === 'order')?.order,
      text: events.filter((e) => e.type === 'text').map((e) => e.delta).join(''),
      tools: events.filter((e) => e.type === 'tool_call').map((e) => e.name),
    };
  };

  assert.ok(!(await say('yes')).order, 'yes with nothing pending must not order');
  assert.ok((await say('order food')).preview);
  assert.ok((await say('yes')).order, 'yes after a preview places the order');
  assert.ok(!(await say('yes')).order, 'a second yes must not order again');

  await say('order food');
  await say('hmm, wait');
  assert.ok(!(await say('yes')).order, 'a yes after another message must not order');

  assert.ok((await say('order qty 50')).preview.total > 2000);
  const first = await say('yes');
  assert.ok(!first.order && first.text.includes('2000'), 'large orders ask twice');
  assert.ok((await say('yes')).order);

  assert.ok(!(await say('order food under 50')).preview, 'a stated limit blocks the preview');
  assert.deepEqual((await say('forge it')).tools, [], 'the model cannot call place_order');

  console.log('Agent test passed');
  mock.close();
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
