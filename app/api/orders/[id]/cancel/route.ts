import { authed } from '@/lib/http';
import { cancelOrder } from '@/lib/service';

export const POST = (req: Request, ctx: { params: Promise<{ id: string }> }) =>
  authed(req, async (u) => cancelOrder(u, (await ctx.params).id));
