import { createServer } from "node:http";
import { moderateListing, type Listing } from "./moderate.ts";

// POST /listings with a listing as JSON: returns the verdict, and the listing goes live only when it is approve.
createServer(async (request, response) => {
  if (request.method !== "POST" || request.url !== "/listings") return void response.writeHead(404).end();
  let raw = "";
  for await (const chunk of request) raw += chunk;
  try {
    const verdict = await moderateListing(JSON.parse(raw) as Listing);
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(verdict));
  } catch (error) {
    response.writeHead(500, { "content-type": "application/json" }).end(JSON.stringify({ error: String(error) }));
  }
}).listen(Number(process.env.PORT ?? 3000), () => console.log(`listing-moderator on :${process.env.PORT ?? 3000}`));
