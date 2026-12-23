import { authed } from '@/lib/http';
import { addToCart, viewCart } from '@/lib/service';

export const GET = (req: Request) => authed(req, viewCart);
export const POST = (req: Request) => authed(req, async (u) => addToCart(u, await req.json()));
