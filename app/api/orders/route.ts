import { authed } from '@/lib/http';
import { listOrders, placeOrder } from '@/lib/service';

export const POST = (req: Request) => authed(req, async (u) => placeOrder(u, await req.json()));
export const GET = (req: Request) => authed(req, listOrders);
