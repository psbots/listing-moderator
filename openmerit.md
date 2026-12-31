# OpenMerit model inventory

Agents, their tasks and the model each task runs on in production, read from the sources below. `node .openmerit/sync.mts` writes this file from `openmerit.json`; do not edit it by hand.

## Sources

| Source | Reads | Read-only access | Last run |
| --- | --- | --- | --- |
| code | src/moderate.ts: the model each chat.completions.create call site names in the code | The repository at the checked-out commit; no credential | ok |

## listing-moderator

| Task | Model | Scope | Read from |
| --- | --- | --- | --- |
| moderate-listing | openrouter/openai/gpt-5-mini | default | code: src/moderate.ts:26 (model: "openai/gpt-5-mini") |

## Changes

- 2026-12-31 09:24 UTC: First inventory: 1 tasks, 1 model selections
