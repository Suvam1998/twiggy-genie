import { createEvalToken } from '@/lib/auth';
import { handle } from '@/lib/http';

export const POST = (req: Request) => handle(async () => createEvalToken(await req.json()));
