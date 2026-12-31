#!/usr/bin/env node
// Reads the model each chat.completions call site names in the code, at the checked-out commit.
// The model is chosen only in the code (src/moderate.ts), so the code is the single source.
import { readFileSync } from "node:fs";

const FILE = "src/moderate.ts";
const source = readFileSync(FILE, "utf8");

// The task each call site maps to, by order of appearance in the file. A call site with no row here
// is reported as unmapped:<file>#<line>, so a new call shows up as a task_added event instead of going
// unnoticed.
const TASKS = [
  { task: "moderate-listing", description: "Checks one new listing against the seller policy; the decision decides whether it goes live" },
];

const create = /\.chat\.completions\.create\s*\(/g;
const rows: Record<string, string | undefined>[] = [];
let site = 0;
for (let match; (match = create.exec(source)) !== null;) {
  const line = source.slice(0, match.index).split("\n").length;
  const body = source.slice(match.index + match[0].length, match.index + match[0].length + 600);
  const named = body.match(/model:\s*(["'`])([^"'`]+)\1/);
  const model = named?.[2] ?? null;
  const task = TASKS[site];
  if (task && model) {
    rows.push({
      agent: "listing-moderator",
      task: task.task,
      model,
      provider: "openrouter",
      scope: "default",
      via: `${FILE}:${line} (model: "${model}")`,
      description: task.description,
    });
  } else {
    rows.push({
      agent: "listing-moderator",
      task: `unmapped:${FILE}#${line}`,
      model: model ?? "unknown",
      provider: "openrouter",
      scope: "default",
      via: `${FILE}:${line}`,
    });
  }
  site += 1;
}

process.stdout.write(`${JSON.stringify(rows)}\n`);
