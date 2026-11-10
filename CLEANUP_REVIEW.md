# Repository cleanup review

Reviewed 10 November 2026. This file records local repository housekeeping; it is
not a live report of GitHub issues, dependency alerts or deployment status.

## Changes

- Removed 12 Turborepo cache and Supabase CLI state files from the Git index.
  Their existing local copies remain available; new clones create their own state.
- Ignored Supabase CLI state, scratch files, Python bytecode, TypeScript build
  metadata and browser test reports so they do not re-enter source control.
- Excluded authoring exports, training materials, packaged agent skills and local
  state from Vercel uploads. Runtime documentation and public assets remain included.
- Moved the university pack generator from `tmp/pdfs` to
  `scripts/build-university-pack.py`, replaced its hard-coded Windows destination
  with a repository-relative default, and added `--output-dir` for safe previews.
- Retained the university review image beside the exported pack under `output/`.
- Added a repository map and tool documentation; corrected a garbled Vite comment.
- Replaced this file's outdated PR/issue lists with the current cleanup scope.

## Intentionally retained

- Application source, migrations and the in-progress Shopify implementation.
- Merchandise artwork, design-kit archives, PDF exports and staff training decks.
- Public videos, downloadable backgrounds, brand assets and deployment workflows.
- Dependencies and lockfiles. No package upgrades or Git history rewrites are part
  of this cleanup. Removing current cache files from tracking does not remove them
  from existing history.

The extracted Cosmic Solstice design kit duplicates some standalone artwork, and
one merchandise artwork file matches the public logo. These are useful asset and
export locations, so they were retained rather than removed based only on hashes.

## Validation

Use `npm run lint`, `npm run typecheck`, `npm run check:local-ai`,
`npm run check:shopify-crm`, `npm run build` and `git diff --check` for the root app.
Run `npm run build --prefix it-hub` separately for the standalone service.
Validation passed for root lint and typecheck, local AI checks, all 20 Shopify
checks, the root production build, and the IT Hub build. The generator was run
with `--output-dir /tmp/q-university-cleanup-preview`: all five PDFs, 12 pages
and review images, and the six-entry ZIP archive were verified. Both staged and
unstaged diffs passed `git diff --check`.

See [repository tools](scripts/README.md) and the [main README](README.md).
