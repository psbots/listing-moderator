# listing-moderator

Stallmart's listing moderator. Every new listing a seller submits is checked against the seller policy (weapons, drugs, counterfeits, live animals, safety, off-platform payment) by one model call before it goes live: `approve` publishes it, `review` sends it to the trust team, `reject` tells the seller why.

```sh
npm install
OPENROUTER_API_KEY=... npm start
curl -s localhost:3000/listings -d '{"title":"Cast iron skillet","description":"10 inch, pre-seasoned","category":"Kitchen","priceUsd":24}'
```

This is a public demo application for [OpenMerit](https://openmerit.ai); the listings it sees are fictional.

## OpenMerit

`openmerit.json` and `openmerit.md` hold the model inventory (agent `listing-moderator` › task `moderate-listing`, currently `openai/gpt-5-mini` on OpenRouter). `node .openmerit/sync.mts` refreshes them from the code; the model is chosen only in the code, so there are no other sources.

Production calls are captured to OpenMerit with `@openmerit/capture` (vendored under `vendor/openmerit-capture`). The server reads `OPENMERIT_URL` and `OPENMERIT_INGEST_KEY` from `.env` (never committed):

```sh
OPENROUTER_API_KEY=...
OPENMERIT_URL=https://openmerit.ai
OPENMERIT_INGEST_KEY=omi_...
```

Without the OpenMerit variables the app still runs and only warns once; no calls are captured.
