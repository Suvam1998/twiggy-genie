import { userFromRequest } from '@/lib/auth';
import { errorInfo } from '@/lib/http';
import { trackOrder } from '@/lib/service';

export const maxDuration = 60;

/** Pushes status changes as server-sent events. Closes before the serverless limit; the client reconnects. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await userFromRequest(req);
    const { id } = await ctx.params;
    let order = await trackOrder(user, id);
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        let last = '';
        const until = Date.now() + 50_000;
        try {
          while (!req.signal.aborted) {
            if (order.status !== last) controller.enqueue(encoder.encode(`data: ${JSON.stringify(order)}\n\n`));
            last = order.status;
            if (last === 'DELIVERED' || last === 'CANCELLED' || Date.now() > until) break;
            await new Promise((r) => setTimeout(r, 2000));
            order = await trackOrder(user, id);
          }
          controller.close();
        } catch {
          // The client went away.
        }
      },
    });
    return new Response(stream, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform' } });
  } catch (e) {
    const { code, message, status } = errorInfo(e);
    return Response.json({ error: { code, message } }, { status });
  }
}
