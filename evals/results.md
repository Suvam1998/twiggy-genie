# Eval results

Run 2026-12-24T06:43:41.776Z against https://twiggy-genie-brown-seven.vercel.app, model gemini-3.5-flash-lite.

| Metric | Value |
|---|---|
| Intents run | 40 |
| Task success | 38/40 (95%) |
| Intents with a constraint violation | 0 |
| Intents that errored | 2 |
| Intents retried after a rate limit | 1 |
| Average tool calls | 3.8 |
| Average latency per intent | 8.0 s |
| Tokens (input / output) | 398248 / 4174 |
| Cost (US$) | 0.0000 |

## Failures

- #7 "a vegetarian dinner without dairy under 350": error: The AI model (gemini-3.5-flash-lite) did not respond within 25 seconds.
- #10 "chinese food, I am allergic to soy": error: The AI model (gemini-3.5-flash-lite) did not respond within 25 seconds.

## Nothing eligible in the dataset

For these, no dish meets the city, diet, allergen and price limits, so ordering nothing is the correct result.

- #34 "a dessert under 150". Genie replied: I couldn't find any desserts under ₹150 right now. Would you like to check out some vegetarian snacks or increase your budget a bit?
