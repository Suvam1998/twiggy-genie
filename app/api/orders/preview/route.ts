import { authed } from '@/lib/http';
import { previewOrder } from '@/lib/service';

export const POST = (req: Request) => authed(req, previewOrder);
