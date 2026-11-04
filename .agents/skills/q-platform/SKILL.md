---
name: q-platform
description: Use when implementing, debugging, validating, or preparing changes in the SHW Digital Services Q platform repository.
---

# Q Platform

Use this skill for work in the Q platform repository. First inspect the current Git status and read applicable `AGENTS.md` instructions. Identify which project a change belongs to: the repository root app, `it-hub`, or another package.

## Validation

Before committing or pushing Q platform changes:

1. From the repository root, run `npm run lint`.
2. From the repository root, run `npm run typecheck` and report it separately from lint, even though they currently invoke the same TypeScript compiler command.
3. For changes in another independently configured package, inspect its `package.json` and run the relevant validation scripts for that package.

If a required check fails, fix the cause and rerun the affected checks. Do not describe a check as passing if it was skipped, blocked, or only partially run. Keep checks separate from commit/push status; only claim a commit or push occurred when Git confirms it.

## Project guidance

The root `tsconfig.json` excludes `it-hub`; root checks do not validate that application. Keep dependency installs in their project directory and use its lockfile. Use a dedicated non-production test environment and test accounts for checks that need Supabase or payment integration credentials. Never point checks at production or use production credentials.
