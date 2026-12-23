import { ZodError } from 'zod';
import { userFromRequest, type User } from './auth';
import { AppError } from './errors';

export function errorInfo(e: unknown) {
  if (e instanceof AppError) return { code: e.code, message: e.message, status: e.status };
  if (e instanceof ZodError) {
    return { code: 'INVALID_INPUT', message: e.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '), status: 400 };
  }
  if (e instanceof SyntaxError) return { code: 'INVALID_JSON', message: 'Request body is not valid JSON', status: 400 };
  console.error(e);
  return { code: 'INTERNAL', message: 'Something went wrong', status: 500 };
}

export async function handle(fn: () => Promise<unknown>): Promise<Response> {
  try {
    return Response.json(await fn());
  } catch (e) {
    const { code, message, status } = errorInfo(e);
    return Response.json({ error: { code, message } }, { status });
  }
}

export const authed = (req: Request, fn: (user: User) => Promise<unknown>) =>
  handle(async () => fn(await userFromRequest(req)));
