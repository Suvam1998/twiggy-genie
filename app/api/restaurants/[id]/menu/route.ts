import { authed } from '@/lib/http';
import { getMenu } from '@/lib/service';

export const GET = (req: Request, ctx: { params: Promise<{ id: string }> }) =>
  authed(req, async (u) => getMenu(u, (await ctx.params).id));
