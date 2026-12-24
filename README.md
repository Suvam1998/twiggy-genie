# Twiggy Genie

Order food from any MCP-capable assistant, or from Twiggy's own chat agent, Genie.

- Live app: https://twiggy-genie-brown-seven.vercel.app
- MCP endpoint: `https://twiggy-genie-brown-seven.vercel.app/mcp` (Streamable HTTP, bearer token)
- Design notes: [ARCHITECTURE.md](ARCHITECTURE.md)

## Test login

`demo@twiggy.test` / `twiggy-demo-123` (vegetarian, peanut allergy, Bengaluru). It is shared, so sign up for a private account.

## Get a test token

```bash
curl -X POST https://YOUR-APP/api/eval/token \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Use it as `Authorization: Bearer <token>`. In MCP Inspector (`npx @modelcontextprotocol/inspector`), choose
Streamable HTTP, enter `https://YOUR-APP/mcp` and add that header.

## Setup

Needs Node 22+ and Postgres. Copy `.env.example` to `.env.local` and fill in `DATABASE_URL` and `LLM_API_KEY`.

```bash
npm install
DATABASE_URL=... npm run seed   # Windows: set "DATABASE_URL=..." first
npm run dev
```

On Vercel, set `DATABASE_URL`, `LLM_API_KEY` (and `LLM_BASE_URL`, `LLM_MODEL` if not using Gemini).
The `vercel-build` script creates the tables and seeds them on every deploy; it is safe to repeat.

## Tests

| Command | Checks |
|---|---|
| `npm test` | Diet, allergen, hours, lifecycle, "yes" and constraint parsing |
| `npm run smoke` | Official MCP client over HTTP: isolation, confirmation ids, ₹2,000 rule (needs a running app) |
| `npm run agent-test` | Genie's confirmation gates with a scripted model. Start the app with `LLM_BASE_URL=http://localhost:4010 LLM_API_KEY=mock` |
| `npm run eval` | The sample intents with the real model (below) |

## Evals

```bash
BASE_URL=https://YOUR-APP EVAL_DELAY_MS=5000 npm run eval
```

Writes [`evals/results.md`](evals/results.md): task success, constraint violations, tool calls, latency, tokens and cost.
The delay helps stay inside free-tier rate limits.

Latest run, 24 Dec 2026, against the live app with `gemini-3.5-flash-lite`:

| Metric | Value |
|---|---|
| Task success | 38/40 (95%) |
| Intents with a constraint violation | 0 |
| Average tool calls | 3.8 |
| Average latency per intent | 8.0 s |
| Tokens (input / output) | 398,248 / 4,174 |
| Cost | US$0 (free tier) |

The two failures were model timeouts (no reply within 25 s). A single retry was added after this run.
One intent hit a rate limit and passed when retried.

## Feature status

| Item | Status |
|---|---|
| M1 Auth and profile | Done |
| M2 Commerce API and simulator | Done |
| M3 MCP server | Done; checked with the official SDK client |
| M4 Genie agent | Done; an order works end to end with Gemini on the live app |
| M5 Guardrails in code | Done |
| M6 Evals | Done; 38/40 on the latest run |
| G1 Streaming and tool trace | Done |
| G2 "Your usual" | Done |
| G3 Live tracking (SSE) | Done |
| Bonus | Voice in and out, Hinglish prompts and yes-words, time-of-day suggestions |
| Group orders | Not built |

## REST API

All except auth and the eval token need the bearer token.

`POST /api/auth/signup|login` · `GET|PUT /api/profile` · `GET /api/restaurants` · `GET /api/restaurants/:id/menu` ·
`GET|POST /api/cart` · `POST /api/orders/preview` · `GET|POST /api/orders` · `GET /api/orders/:id` ·
`GET /api/orders/:id/stream` · `POST /api/orders/:id/cancel` · `POST|DELETE /api/chat`

## AI usage log

- 23 Dec: Claude (Sonnet 5.6) wrote the first version of the schema, commerce logic, MCP server, API routes and tests.
- 24 Dec: Claude (Sonnet 5.6) wrote the first version of the Genie agent, web UI, eval script, tests and docs.
- 24 Dec: With Claude, fixed a model timeout (switched to gemini-3.5-flash-lite), restyled the UI, and fixed wrong reply language and a dropped spice filter seen in live testing.
