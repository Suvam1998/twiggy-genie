import { updateProfile } from '@/lib/auth';
import { authed } from '@/lib/http';

export const GET = (req: Request) => authed(req, async (u) => u);
export const PUT = (req: Request) => authed(req, async (u) => updateProfile(u, await req.json()));
