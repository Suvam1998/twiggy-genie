/** Commerce logic shared by the REST API and the MCP tools. */
import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import type { User } from './auth';
import { query, withUserLock } from './db';
import { AppError } from './errors';
import { isOpen, travelMinutes } from './geo';
import { HIGH_VALUE_LIMIT, violation } from './guardrails';

const CONFIRMATION_TTL_MINUTES = 10;

export const searchSchema = z.object({
  query: z.string().max(100).optional().describe('Words to match in dish or restaurant names, e.g. "biryani". Not for tastes like "spicy": use min_spice"'),
  cuisine: z.string().max(50).optional(),
  veg_only: z.boolean().optional(),
  max_price: z.number().positive().optional().describe('Maximum price of one dish in rupees'),
  min_rating: z.number().min(0).max(5).optional().describe('Minimum restaurant rating'),
  max_eta_minutes: z.number().positive().optional().describe('Maximum delivery time: prep plus travel'),
  min_spice: z.number().int().min(1).max(5).optional(),
  max_spice: z.number().int().min(1).max(5).optional(),
  limit: z.number().int().min(1).max(20).default(8),
});

// `description` is deliberately never selected.
const DISH_SQL = `
  SELECT d.id, d.restaurant_id, d.name, d.veg_type, d.jain_friendly, d.spice_level, d.allergens,
         d.price, d.prep_minutes, d.rating,
         r.name AS restaurant_name, r.cuisine, r.city, r.lat, r.lng, r.rating AS restaurant_rating,
         r.is_open, r.open_hours
  FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id`;

const dishView = (d: any, user: User) => ({
  dish_id: d.id, name: d.name, price: d.price, veg_type: d.veg_type, jain_friendly: d.jain_friendly,
  spice_level: d.spice_level, allergens: d.allergens as string[], rating: d.rating,
  eta_minutes: d.prep_minutes + travelMinutes(d, user),
});

export async function searchRestaurants(user: User, input: z.input<typeof searchSchema>) {
  const f = searchSchema.parse(input);
  const rows = await query(`${DISH_SQL} WHERE r.city = $1 ORDER BY d.rating DESC, d.price, d.id`, [user.city]);
  const words = f.query?.toLowerCase().split(/\s+/).filter(Boolean) ?? [];
  const found = new Map<string, any>();
  for (const d of rows) {
    if (!isOpen(d) || violation(user, d)) continue;
    const view = dishView(d, user);
    const text = `${d.name} ${d.restaurant_name}`.toLowerCase();
    if (!words.every((w) => text.includes(w))) continue;
    if (f.cuisine && d.cuisine.toLowerCase() !== f.cuisine.toLowerCase()) continue;
    if (f.veg_only && d.veg_type !== 'veg') continue;
    if (f.max_price && d.price > f.max_price) continue;
    if (f.min_rating && d.restaurant_rating < f.min_rating) continue;
    if (f.max_eta_minutes && view.eta_minutes > f.max_eta_minutes) continue;
    if (f.min_spice && d.spice_level < f.min_spice) continue;
    if (f.max_spice && d.spice_level > f.max_spice) continue;
    const r = found.get(d.restaurant_id) ?? {
      restaurant_id: d.restaurant_id, name: d.restaurant_name, cuisine: d.cuisine,
      rating: d.restaurant_rating, matching_dishes: [] as ReturnType<typeof dishView>[],
    };
    if (r.matching_dishes.length < 5) r.matching_dishes.push(view);
    found.set(d.restaurant_id, r);
  }
  return { restaurants: [...found.values()].sort((a, b) => b.rating - a.rating).slice(0, f.limit) };
}

export async function getMenu(user: User, restaurantId: string) {
  const [r] = await query('SELECT id, name, city, cuisine, rating, is_open, open_hours FROM restaurants WHERE id = $1',
    [restaurantId]);
  if (!r) throw new AppError('NOT_FOUND', `No restaurant ${restaurantId}`, 404);
  const rows = await query(`${DISH_SQL} WHERE d.restaurant_id = $1 ORDER BY d.id`, [restaurantId]);
  const safe = rows.filter((d) => !violation(user, d));
  return {
    restaurant_id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, rating: r.rating,
    open: isOpen(r), delivers_to_you: r.city === user.city,
    dishes: safe.map((d) => dishView(d, user)),
    hidden_for_your_diet_or_allergies: rows.length - safe.length,
  };
}

interface CartRow {
  id: string; name: string; price: number; quantity: number; prep_minutes: number; veg_type: string;
  jain_friendly: boolean; allergens: string[]; restaurant_id: string; restaurant_name: string;
  city: string; lat: number; lng: number; is_open: boolean; open_hours: string;
}

async function cartRows(c: PoolClient, userId: string): Promise<CartRow[]> {
  const res = await c.query(
    `SELECT x.*, i.quantity FROM cart_items i JOIN (${DISH_SQL}) x ON x.id = i.dish_id
     WHERE i.user_id = $1 ORDER BY x.id`, [userId]);
  return res.rows;
}

function cartView(user: User, rows: CartRow[]) {
  const total = rows.reduce((s, r) => s + r.price * r.quantity, 0);
  return {
    restaurant_id: rows[0]?.restaurant_id ?? null,
    restaurant_name: rows[0]?.restaurant_name ?? null,
    items: rows.map((r) => ({
      dish_id: r.id, name: r.name, quantity: r.quantity, unit_price: r.price, line_total: r.price * r.quantity,
    })),
    total,
    eta_minutes: rows.length ? Math.max(...rows.map((r) => r.prep_minutes)) + travelMinutes(rows[0], user) : null,
    budget: user.budget,
    over_budget: total > user.budget,
  };
}

/** Re-run every rule against the current cart and profile. */
function assertOrderable(user: User, rows: CartRow[]) {
  if (!rows.length) throw new AppError('EMPTY_CART', 'Your cart is empty');
  if (rows[0].city !== user.city) throw new AppError('OUT_OF_AREA', `${rows[0].restaurant_name} does not deliver to ${user.city}`);
  if (!isOpen(rows[0])) throw new AppError('RESTAURANT_CLOSED', `${rows[0].restaurant_name} is closed`);
  for (const row of rows) {
    const why = violation(user, row);
    if (why) throw new AppError('SAFETY_BLOCK', why);
  }
}

const cartHash = (user: User, rows: CartRow[]) =>
  createHash('sha256')
    .update(JSON.stringify([user.address, user.lat, user.lng, rows.map((r) => [r.id, r.quantity, r.price])]))
    .digest('hex');

export const addSchema = z.object({
  dish_id: z.string().max(10),
  quantity: z.number().int().min(0).max(50).default(1)
    .describe('Final quantity of this dish in the cart (not an increment). 0 removes it.'),
  replace_cart: z.boolean().default(false)
    .describe('Empty the cart first. Needed when switching restaurant; ask the user before using it.'),
});

export async function addToCart(user: User, input: z.input<typeof addSchema>) {
  const a = addSchema.parse(input);
  return withUserLock(user.id, async (c) => {
    if (a.replace_cart) await c.query('DELETE FROM cart_items WHERE user_id = $1', [user.id]);
    if (a.quantity === 0) {
      await c.query('DELETE FROM cart_items WHERE user_id = $1 AND dish_id = $2', [user.id, a.dish_id]);
    } else {
      const dish = (await c.query(`${DISH_SQL} WHERE d.id = $1`, [a.dish_id])).rows[0];
      if (!dish) throw new AppError('NOT_FOUND', `No dish ${a.dish_id}`, 404);
      assertOrderable(user, [{ ...dish, quantity: a.quantity }]);
      const current = await cartRows(c, user.id);
      if (current.length && current[0].restaurant_id !== dish.restaurant_id) {
        throw new AppError('DIFFERENT_RESTAURANT',
          `Your cart has items from ${current[0].restaurant_name}. Set replace_cart to start a new one.`, 409);
      }
      await c.query(
        `INSERT INTO cart_items VALUES ($1,$2,$3)
         ON CONFLICT (user_id, dish_id) DO UPDATE SET quantity = EXCLUDED.quantity`,
        [user.id, a.dish_id, a.quantity]);
    }
    return cartView(user, await cartRows(c, user.id));
  });
}

export const viewCart = (user: User) =>
  withUserLock(user.id, async (c) => cartView(user, await cartRows(c, user.id)));

export function previewOrder(user: User) {
  return withUserLock(user.id, async (c) => {
    const rows = await cartRows(c, user.id);
    assertOrderable(user, rows);
    const view = cartView(user, rows);
    const conf = (await c.query(
      `INSERT INTO confirmations (user_id, cart_hash, total, expires_at)
       VALUES ($1,$2,$3, now() + make_interval(mins => $4)) RETURNING id, expires_at`,
      [user.id, cartHash(user, rows), view.total, CONFIRMATION_TTL_MINUTES])).rows[0];
    return {
      ...view,
      delivery_address: user.address,
      confirmation_id: conf.id as string,
      expires_at: (conf.expires_at as Date).toISOString(),
      requires_high_value_confirmation: view.total > HIGH_VALUE_LIMIT,
      next_step: view.total > HIGH_VALUE_LIMIT
        ? `Total is above ₹${HIGH_VALUE_LIMIT}. Show this to the user, ask them to confirm the large amount, and only then call place_order with confirm_high_value=true.`
        : 'Show this to the user and call place_order only after they say yes.',
    };
  });
}

export const placeSchema = z.object({
  confirmation_id: z.string().uuid().describe('From preview_order'),
  confirm_high_value: z.boolean().default(false)
    .describe(`Set only after the user explicitly approved a total above ₹${HIGH_VALUE_LIMIT}`),
});

export async function placeOrder(user: User, input: z.input<typeof placeSchema>) {
  const p = placeSchema.parse(input);
  const orderId = await withUserLock(user.id, async (c) => {
    const conf = (await c.query(
      `SELECT cart_hash, total, used_at, expires_at <= now() AS expired
       FROM confirmations WHERE id = $1 AND user_id = $2`, [p.confirmation_id, user.id])).rows[0];
    if (!conf || conf.used_at || conf.expired) {
      throw new AppError('INVALID_CONFIRMATION', 'Confirmation id is invalid, used or expired. Call preview_order again.', 409);
    }
    const rows = await cartRows(c, user.id);
    assertOrderable(user, rows);
    if (cartHash(user, rows) !== conf.cart_hash) {
      throw new AppError('CART_CHANGED', 'The cart or address changed since the preview. Call preview_order again.', 409);
    }
    if (conf.total > HIGH_VALUE_LIMIT && !p.confirm_high_value) {
      throw new AppError('HIGH_VALUE_CONFIRMATION_REQUIRED',
        `₹${conf.total} is above ₹${HIGH_VALUE_LIMIT}. Ask the user again, then retry with confirm_high_value=true.`, 409);
    }
    const view = cartView(user, rows);
    const order = (await c.query(
      `INSERT INTO orders (user_id, restaurant_id, items, total, address, prep_minutes, eta_minutes)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [user.id, view.restaurant_id, JSON.stringify(view.items), view.total, user.address,
       Math.max(...rows.map((r) => r.prep_minutes)), view.eta_minutes])).rows[0];
    await c.query('UPDATE confirmations SET used_at = now() WHERE id = $1', [p.confirmation_id]);
    await c.query('DELETE FROM cart_items WHERE user_id = $1', [user.id]);
    return order.id as string;
  });
  return trackOrder(user, orderId);
}

export const STATUSES = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'] as const;

/**
 * Order-status simulator. Status is a function of elapsed time, so no background worker is
 * needed on serverless. SIM_SPEED = simulated minutes per real minute.
 */
export function statusAt(elapsedMs: number, prep: number, eta: number): (typeof STATUSES)[number] {
  const speed = Number(process.env.SIM_SPEED) || 10;
  const m = (elapsedMs / 60000) * speed;
  if (m >= eta) return 'DELIVERED';
  if (m >= prep) return 'OUT_FOR_DELIVERY';
  if (m >= 3) return 'PREPARING';
  if (m >= 1) return 'ACCEPTED';
  return 'PLACED';
}

const orderView = (o: any) => ({
  order_id: o.id as string,
  status: o.cancelled_at ? 'CANCELLED' : statusAt(Date.now() - o.placed_at.getTime(), o.prep_minutes, o.eta_minutes),
  restaurant_id: o.restaurant_id as string,
  items: o.items as ReturnType<typeof cartView>['items'],
  total: o.total as number,
  eta_minutes: o.eta_minutes as number,
  delivery_address: o.address as string,
  placed_at: o.placed_at.toISOString() as string,
});

async function findOrder(user: User, orderId: string, c?: PoolClient) {
  const id = z.string().uuid().parse(orderId);
  const sql = 'SELECT * FROM orders WHERE id = $1 AND user_id = $2';
  const [o] = c ? (await c.query(sql, [id, user.id])).rows : await query(sql, [id, user.id]);
  if (!o) throw new AppError('NOT_FOUND', 'No such order', 404);
  return o;
}

export const trackOrder = async (user: User, orderId: string) => orderView(await findOrder(user, orderId));

export async function cancelOrder(user: User, orderId: string) {
  return withUserLock(user.id, async (c) => {
    const current = orderView(await findOrder(user, orderId, c));
    if (current.status === 'CANCELLED') return current;
    if (!['PLACED', 'ACCEPTED'].includes(current.status)) {
      throw new AppError('TOO_LATE_TO_CANCEL', `The order is already ${current.status}`, 409);
    }
    await c.query('UPDATE orders SET cancelled_at = now() WHERE id = $1', [current.order_id]);
    return { ...current, status: 'CANCELLED' };
  });
}

/** The user's most repeated past orders, for "your usual". */
export async function usualOrders(user: User) {
  return query<{ restaurant_name: string; dishes: string; times: number }>(
    `SELECT r.name AS restaurant_name, x.dishes, count(*)::int AS times
     FROM (SELECT o.restaurant_id, o.placed_at,
             (SELECT string_agg((i->>'quantity') || 'x ' || (i->>'name'), ', ' ORDER BY i->>'name')
              FROM jsonb_array_elements(o.items) i) AS dishes
           FROM orders o WHERE o.user_id = $1 AND o.cancelled_at IS NULL) x
     JOIN restaurants r ON r.id = x.restaurant_id
     GROUP BY r.name, x.dishes ORDER BY count(*) DESC, max(x.placed_at) DESC LIMIT 3`, [user.id]);
}

export async function listOrders(user: User) {
  const rows = await query('SELECT * FROM orders WHERE user_id = $1 ORDER BY placed_at DESC LIMIT 10', [user.id]);
  return { orders: rows.map(orderView) };
}
