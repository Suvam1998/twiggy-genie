import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { userFromRequest } from '@/lib/auth';
import { errorInfo } from '@/lib/http';
import { buildServer } from '@/lib/mcp';

/** Stateless Streamable HTTP: a fresh server per request, so any serverless instance can answer. */
export async function POST(req: Request) {
  let user;
  try {
    user = await userFromRequest(req);
  } catch (e) {
    const { code, message, status } = errorInfo(e);
    return Response.json({ error: { code, message } },
      { status, headers: status === 401 ? { 'WWW-Authenticate': 'Bearer' } : {} });
  }
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await buildServer(user).connect(transport);
  return transport.handleRequest(req);
}

const notAllowed = () => new Response(null, { status: 405, headers: { Allow: 'POST' } });
export { notAllowed as GET, notAllowed as DELETE };
