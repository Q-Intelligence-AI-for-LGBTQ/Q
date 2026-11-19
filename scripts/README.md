# Repository tools

Run application checks from the repository root using the commands in
[`package.json`](../package.json). These tools are separate from the standalone
[`it-hub`](../it-hub/README.md) service and its dependencies.

## Checks

- `npm run check:release`: fail-fast root release gate: types, all isolated
  feature regressions and production build. It does not send live mail, charge
  payments, call a live AI provider or mutate hosted databases. Install and
  build the standalone IT Hub separately. Production acceptance and recovery
  evidence remain required in `docs/production-readiness.md`.
- `npm run check:secure-storage`: encrypted-record authentication, commit/abort,
  quota, revision conflicts and legacy ciphertext migration checks. This tests
  the persistence primitive; it does not prove application data is encrypted.
- `npm run check:account-vault`: account ownership, immutable session handles,
  locking, serialized writes, stale-tab conflicts and verified plaintext copies.
- `npm run check:encrypted-app-storage`: typed private app records, immutable
  save inputs, atomic backup restore, concurrency, quota and validation. It
  verifies the encrypted API; normal-screen migration is tracked separately.
- `npm run check:vault-browser`: isolated setup/unlock/lock/reload and account
  switching tests. Uses installed Chrome on Windows and Playwright Chromium on
  CI (`npx playwright install --with-deps chromium`); `PLAYWRIGHT_CHANNEL` can
  override the browser channel. It runs a Vite-only fixture with synthetic data,
  not the deployed application's signed-in journeys.

- `npm run lint` and `npm run typecheck`: root TypeScript checks.
- `npm run build`: frontend and Node server production build.
- `npm run check:local-ai`: local AI regression checks.
- `npm run check:shopify-crm`: merchandise webhook, order-management and isolated
  database tests; no live store credentials are needed.
- Other `check:*` commands cover their named feature. Read a tool before running
  it: provider diagnostics such as PayPal or OpenAI can need test credentials and
  network access. Use dedicated non-production accounts for integration checks.

## University PDF pack

`build-university-pack.py` is the editable generator for the deliverables in
[`output/pdf/university-pack`](../output/pdf/university-pack). It requires Python 3,
ReportLab (`reportlab`) and PyMuPDF (`pymupdf`, imported as `fitz`).

```sh
python3 scripts/build-university-pack.py
```

The default destination is relative to the repository, independent of the current
working directory. To preview a rebuild without overwriting the published pack:

```sh
python3 scripts/build-university-pack.py --output-dir /tmp/q-university-preview
```

The generator writes five PDFs, per-page review images, editable Markdown,
`quality-check.json` and a ZIP archive. The content and edition date are authored
in the script; this command does not refresh the source material or approve it.

## Generated and local files

Keep scratch work under the ignored `tmp/` directory. Python bytecode, test reports,
Turborepo cache and Supabase CLI state are ignored. Keep useful authoring source
here, publishable media under `public/`, and intentional export deliverables under
`output/`.
