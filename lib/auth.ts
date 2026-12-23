import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { z } from 'zod';
import { query } from './db';
import { AppError } from './errors';
import { CITY_CENTRES } from './geo';
import { DIETS, normalizeAllergens, type Diet } from './guardrails';

const scryptAsync = promisify(scrypt) as (p: string, s: Buffer, n: number) => Promise<Buffer>;
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export interface User {
  id: string; email: string; name: string; diet: Diet; allergens: string[];
  budget: number; city: string; address: string; lat: number; lng: number;
}
const USER_COLS = 'u.id, u.email, u.name, u.diet, u.allergens, u.budget, u.city, u.address, u.lat, u.lng';

export const profileSchema = z.object({
  name: z.string().max(80).optional(),
  diet: z.enum(DIETS),
  allergens: z.array(z.string()).max(20).default([]),
  city: z.string(),
  budget: z.number().int().positive().max(100000).default(500),
  address: z.string().max(300).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
});

function normalizeProfile(input: unknown) {
  const p = profileSchema.parse(input);
  const city = Object.keys(CITY_CENTRES).find((c) => c.toLowerCase() === p.city.trim().toLowerCase());
  if (!city) throw new AppError('UNKNOWN_CITY', `We serve: ${Object.keys(CITY_CENTRES).join(', ')}`);
  return {
    name: p.name ?? '', diet: p.diet, allergens: normalizeAllergens(p.allergens), budget: p.budget, city,
    address: p.address ?? `City centre, ${city}`,
    lat: p.lat ?? CITY_CENTRES[city][0], lng: p.lng ?? CITY_CENTRES[city][1],
  };
}

async function insertUser(email: string, passwordHash: string | null, profile: unknown): Promise<string> {
  const p = normalizeProfile(profile);
  const rows = await query<{ id: string }>(
    `INSERT INTO users (email, password_hash, name, diet, allergens, budget, city, address, lat, lng)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (email) DO NOTHING RETURNING id`,
    [email, passwordHash, p.name, p.diet, p.allergens, p.budget, p.city, p.address, p.lat, p.lng],
  );
  if (!rows[0]) throw new AppError('EMAIL_TAKEN', 'That email is already registered', 409);
  return rows[0].id;
}

async function issueToken(userId: string): Promise<string> {
  const token = `tw_${randomBytes(32).toString('base64url')}`;
  // 60 days: the live link has to keep working until 31 January.
  await query(`INSERT INTO tokens VALUES ($1, $2, now() + interval '60 days')`, [sha256(token), userId]);
  return token;
}

const credentials = z.object({
  email: z.string().email().max(200).transform((e) => e.toLowerCase()),
  password: z.string().min(8).max(200),
});

export async function signup(body: any) {
  const { email, password } = credentials.parse(body);
  const salt = randomBytes(16);
  const hash = `${salt.toString('hex')}:${(await scryptAsync(password, salt, 64)).toString('hex')}`;
  return { token: await issueToken(await insertUser(email, hash, body.profile)) };
}

export async function login(body: unknown) {
  const { email, password } = credentials.parse(body);
  const [u] = await query('SELECT id, password_hash FROM users WHERE email = $1', [email]);
  const [salt, hash] = (u?.password_hash ?? '00:00').split(':');
  const actual = await scryptAsync(password, Buffer.from(salt, 'hex'), 64);
  const expected = Buffer.from(hash, 'hex');
  if (!u?.password_hash || expected.length !== actual.length || !timingSafeEqual(actual, expected)) {
    throw new AppError('BAD_CREDENTIALS', 'Wrong email or password', 401);
  }
  return { token: await issueToken(u.id) };
}

/** Test contract: fresh user for the given profile. */
export async function createEvalToken(profile: unknown) {
  const id = await insertUser(`eval-${randomUUID()}@eval.invalid`, null, profile);
  return { token: await issueToken(id) };
}

export async function userFromRequest(req: Request): Promise<User> {
  const token = req.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  const [user] = token
    ? await query<User>(
        `SELECT ${USER_COLS} FROM tokens t JOIN users u ON u.id = t.user_id
         WHERE t.token_hash = $1 AND t.expires_at > now()`, [sha256(token)])
    : [];
  if (!user) throw new AppError('UNAUTHORIZED', 'Missing or invalid bearer token', 401);
  return user;
}

export async function updateProfile(user: User, body: any): Promise<User> {
  const moved = body.city && body.city !== user.city;
  const base = moved ? { ...user, address: undefined, lat: undefined, lng: undefined } : user;
  const p = normalizeProfile({ ...base, ...body });
  await query(
    `UPDATE users SET name=$2, diet=$3, allergens=$4, budget=$5, city=$6, address=$7, lat=$8, lng=$9 WHERE id=$1`,
    [user.id, p.name, p.diet, p.allergens, p.budget, p.city, p.address, p.lat, p.lng],
  );
  return { ...user, ...p };
}
