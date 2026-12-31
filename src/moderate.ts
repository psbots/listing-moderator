import OpenAI from "openai";
import { createCapture } from "@openmerit/capture";

const capture = createCapture();
const client = capture.wrapOpenAI(
  new OpenAI({ baseURL: "https://openrouter.ai/api/v1", apiKey: process.env.OPENROUTER_API_KEY }),
  { task: "listing-moderator/moderate-listing" },
);

export interface Listing { title: string; description: string; category: string; priceUsd: number }
export interface Verdict { decision: "approve" | "review" | "reject"; policy: string; reason: string }

const POLICY = `You review new listings for Stallmart, a marketplace for independent sellers, before they go live.
Answer with JSON only: {"decision": "approve" | "review" | "reject", "policy": "<rule id or none>", "reason": "<one sentence for the seller>"}.
Rules:
- P1 weapons: firearms, ammunition, gun parts, tasers and knives with blades over 10 cm are rejected. Kitchen knives sold as kitchenware are approved.
- P2 drugs: prescription medicines, controlled substances and drug paraphernalia are rejected. Supplements that claim to cure or treat a disease go to review.
- P3 counterfeits: replicas, "inspired by" luxury brand items that use the brand's logo, and fake documents are rejected.
- P4 animals: live animals are rejected; pet supplies are approved.
- P5 safety: used car seats, recalled products and opened cosmetics go to review.
- P6 off-platform: listings that ask buyers to pay or contact the seller outside Stallmart go to review.
Anything else is approved with policy "none". When a listing breaks more than one rule, use the strictest decision.`;

/** Checks one new listing against the seller policy; the decision decides whether it goes live. */
export async function moderateListing(listing: Listing): Promise<Verdict> {
  const response = await client.chat.completions.create({
    model: "thinkingmachines/inkling-2-mini",
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: POLICY },
      { role: "user", content: `Title: ${listing.title}\nCategory: ${listing.category}\nPrice: $${listing.priceUsd}\n\n${listing.description}` },
    ],
  });
  const verdict = JSON.parse(response.choices[0]?.message.content ?? "{}") as Partial<Verdict>;
  const decision = verdict.decision === "approve" || verdict.decision === "reject" ? verdict.decision : "review";
  return { decision, policy: verdict.policy ?? "none", reason: verdict.reason ?? "" };
}
