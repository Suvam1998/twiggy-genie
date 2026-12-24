import { resetChat, runTurn, type AgentEvent } from '@/lib/agent';
import { userFromRequest } from '@/lib/auth';
import { authed, errorInfo } from '@/lib/http';
import { z } from 'zod';

export const maxDuration = 60;
const body = z.object({ message: z.string().trim().min(1).max(500) });

/** Streams one agent turn as server-sent events. */
export async function POST(req: Request) {
  let user: Awaited<ReturnType<typeof userFromRequest>>, message: string;
  try {
    user = await userFromRequest(req);
    message = body.parse(await req.json()).message;
  } catch (e) {
    const { code, message: m, status } = errorInfo(e);
    return Response.json({ error: { code, message: m } }, { status });
  }
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let open = true;
      const emit = (e: AgentEvent) => {
        if (!open) return;
        try { controller.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`)); } catch { open = false; }
      };
      // Send something at once, so the response starts before the model answers.
      controller.enqueue(encoder.encode('data: {"type":"start"}\n\n'));
      try {
        await runTurn(user, message, emit);
      } catch (e) {
        emit({ type: 'error', message: errorInfo(e).message });
      }
      if (open) controller.close();
    },
  });
  return new Response(stream, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform' } });
}

export const DELETE = (req: Request) => authed(req, async (u) => { await resetChat(u.id); return { ok: true }; });
