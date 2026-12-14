# Changelog

## 1.0.0 — 2026-12-13

- First versioned release. Package identity fixed (`gitpilot`, MIT,
  matching the LICENSE file; was `react-example` / `UNLICENSED`).
- README security section now describes both modes honestly: static
  GitHub Pages build (direct to api.github.com, RAM-only token) and the
  optional self-hosted server mode (`server.ts`, AI Deep Scan).
- `.env.example` cleaned up with placeholder values and mode notes.
- `metadata.json` corrected from the old ALPR Lite Studio template.
- Added `npm run check` (TypeScript + unit tests) and `npm run dev:static`.
- Unit tests verified: 11/11 passing (bulk commits, upload limits).

## Earlier

- Mobile repo/branch picker, folder & ZIP build staging, single-commit
  bulk uploads via createCommitOnBranch, live Actions monitor with
  artifact downloads, installable PWA on GitHub Pages.
