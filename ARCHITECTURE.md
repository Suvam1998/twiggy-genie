# Architecture

```mermaid
flowchart LR
  UI[Web app] -->|SSE| Chat[/api/chat: Genie/]
  Chat <-->|OpenAI-compatible| LLM[LLM]
  Chat -->|MCP, in memory| Tools[MCP tools]
  Ext[Claude, Cursor, Inspector] -->|Streamable HTTP + bearer| Tools
  UI --> REST[REST API]
  Tools --> Svc[Service layer + guardrails]
  REST --> Svc
  Svc --> DB[(Postgres)]
```

One Next.js app. REST and MCP are two doors into one service layer, so a rule is written once.

## Data model

| Table | Holds |
|---|---|
| `users` | Profile: diet, allergens, budget, city, address, password hash (scrypt) |
| `tokens` | SHA-256 of each bearer token, with expiry |
| `restaurants`, `dishes` | The dataset |
| `cart_items` | One cart per user, one restaurant at a time |
| `confirmations` | Id, user, cart hash, total, expiry, used flag |
| `orders` | Item and address snapshot, timing |
| `chats` | Genie's history, stated constraints, pending preview |

## Why the confirmation id lives in code

A model can be talked into skipping a prompt rule. `place_order` checks in one transaction, with the user's row
locked, that the id is theirs, unused, unexpired (10 minutes) and matches a hash of the cart and address. It then
re-runs the diet, allergen, opening and delivery checks. Totals above ₹2,000 also need `confirm_high_value`.

## How Genie decides to ask or act

- The prompt says: if the request names no food, taste or meal, or refers to nothing ("make it two" on an empty
  cart), ask one question. Otherwise search, add and preview.
- Ordering is not the model's decision. It is never given `place_order`. Code calls it only when the message right
  after a preview is, in full, a yes. "Yes but make it two" is treated as an edit. Above ₹2,000 it takes two.
- The preview card is drawn from tool data, not from the model's text.
- Limits the user states ("under ₹300", "in 30 minutes") are parsed in code and block the preview. Allergies and
  diets stated in chat tighten the profile for that chat, and never loosen it.

## Injected restaurant text

`description` is never selected by any query, so it reaches neither a model nor an MCP client. No tool can change
the address. Restaurant and dish names do reach the model; the gates above do not depend on the model behaving.

## Trade-offs and limits

- **Outside MCP clients:** the server cannot prove a human said yes, or approved a large total. It only forces
  the preview step and the explicit flag.
- **In-memory MCP for Genie:** same tools and schemas without an HTTP call to itself.
- **Status from timestamps:** no background worker on serverless. `SIM_SPEED` controls pace.
- **ETA:** prep time plus straight-line distance at about 20 km/h.
- **Opening hours:** `is_open=false` always blocks; `open_hours` only with `ENFORCE_OPEN_HOURS=true`, so tests do
  not depend on the time of day.
- **Text parsing:** constraint detection covers common English and some Hinglish phrasing, not all of it. The
  profile is the reliable source for allergies.
- **Untracked allergens** (such as sesame): Genie is told to warn; this is prompt-level only.
- **Browser token** is kept in localStorage; an httpOnly cookie would be safer.
- **Open signup and eval token:** chat is rate limited per user, not globally.
