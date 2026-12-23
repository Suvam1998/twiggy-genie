import { login, signup } from '@/lib/auth';
import { AppError } from '@/lib/errors';
import { handle } from '@/lib/http';

export const POST = (req: Request, ctx: { params: Promise<{ action: string }> }) =>
  handle(async () => {
    const { action } = await ctx.params;
    if (action === 'signup') return signup(await req.json());
    if (action === 'login') return login(await req.json());
    throw new AppError('NOT_FOUND', 'Unknown auth action', 404);
  });
