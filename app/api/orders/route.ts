import { authed } from '@/lib/http';
import { placeOrder } from '@/lib/service';

export const POST = (req: Request) => authed(req, async (u) => placeOrder(u, await req.json()));
