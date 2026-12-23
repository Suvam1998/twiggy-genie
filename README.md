# Twiggy Genie

Food ordering from any MCP-capable assistant.

## Setup

Needs Node 22+ and Postgres.

```bash
npm install
cp .env.example .env.local      # set DATABASE_URL
export DATABASE_URL=...         # same value, for the seed script
npm run seed
npm run dev
npm test                        # unit tests
npm run smoke                   # end to end over MCP, with the dev server running
```

## Get a test token

```bash
curl -X POST http://localhost:3000/api/eval/token \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Use it as `Authorization: Bearer <token>` on `http://localhost:3000/mcp`.
In MCP Inspector (`npx @modelcontextprotocol/inspector`), pick Streamable HTTP, enter the URL and add the header.

## Feature status

| Requirement | Status |
|---|---|
| M1 Auth and profile | API done, no UI |
| M2 Commerce API and simulator | Done |
| M3 MCP server | Done, checked with the official SDK client |
| M4 Genie agent | Not started |
| M5 Guardrails | Done in the commerce layer |
| M6 Evals | Not started |

## AI usage log

- 23 Dec: Claude (Sonnet 5.6) wrote the first version of the schema, commerce logic, MCP server, API routes and tests.
