# listing-moderator

Stallmart's listing moderator. Every new listing a seller submits is checked against the seller policy (weapons, drugs, counterfeits, live animals, safety, off-platform payment) by one model call before it goes live: `approve` publishes it, `review` sends it to the trust team, `reject` tells the seller why.

```sh
npm install
OPENROUTER_API_KEY=... npm start
curl -s localhost:3000/listings -d '{"title":"Cast iron skillet","description":"10 inch, pre-seasoned","category":"Kitchen","priceUsd":24}'
```

This is a public demo application for [OpenMerit](https://openmerit.ai); the listings it sees are fictional.
