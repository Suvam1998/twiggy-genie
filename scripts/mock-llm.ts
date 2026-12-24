/** A scripted stand-in for the model, so the agent loop and its gates can be tested without a key. */
import { createServer } from 'node:http';

const sse = (delta: object) => `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`;

export function startMockLlm(port: number) {
  return createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const { messages, tools } = JSON.parse(body);
      if (tools.some((t: any) => t.function.name === 'place_order')) { res.writeHead(400); return res.end('place_order exposed'); }
      const lastUser = messages.map((m: any) => m.role).lastIndexOf('user');
      const text: string = messages[lastUser].content;
      const results = messages.slice(lastUser + 1).filter((m: any) => m.role === 'tool').map((m: any) => JSON.parse(m.content));
      const call = (name: string, args: object) =>
        sse({ tool_calls: [{ index: 0, id: `c${messages.length}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] });

      let out: string;
      const qty = Number(text.match(/qty (\d+)/)?.[1] ?? 1);
      if (text.includes('forge')) out = results.length ? sse({ content: 'refused' }) : call('place_order', { confirmation_id: 'x' });
      else if (!text.startsWith('order')) out = sse({ content: 'What would you like?' });
      else if (results.length === 0) out = call('search_restaurants', {});
      else if (results.length === 1) out = call('add_to_cart', { dish_id: results[0].restaurants[0].matching_dishes[0].dish_id, quantity: qty, replace_cart: true });
      else if (results.length === 2) out = call('preview_order', {});
      else out = sse({ content: typeof results[2] === 'string' ? 'Over your limit.' : 'Reply yes to order.' });

      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.end(out + `data: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":5}}\n\ndata: [DONE]\n\n`);
    });
  }).listen(port);
}
