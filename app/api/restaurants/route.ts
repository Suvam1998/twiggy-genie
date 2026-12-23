import { authed } from '@/lib/http';
import { searchRestaurants } from '@/lib/service';

const NUMERIC = ['max_price', 'min_rating', 'max_eta_minutes', 'min_spice', 'max_spice', 'limit'];

export const GET = (req: Request) =>
  authed(req, async (u) => {
    const input: Record<string, unknown> = {};
    for (const [k, v] of new URL(req.url).searchParams) {
      input[k] = NUMERIC.includes(k) ? Number(v) : k === 'veg_only' ? v === 'true' : v;
    }
    return searchRestaurants(u, input);
  });
