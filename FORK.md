# Fork status

This repository is a public fork of
[`midday-ai/midday`](https://github.com/midday-ai/midday). The initial upstream
state is preserved before fork-specific development begins.

## Provenance

- Imported on: 2026-08-09
- Upstream commit: `51587319f26a0ffaa9dfccab1920373cb65689b7`
- Archival tag: `upstream-initial-import-2026-08-09-5158731`
- Upstream repository: <https://github.com/midday-ai/midday>

The archival tag points to the unmodified upstream commit. Fork-specific
changes begin after that commit on the `self-hosted` branch.

## Goal

Maintain a self-hostable personal edition while preserving the project's
license notices, attribution, and corresponding source. Wind-down behavior and
hosted-service assumptions will only be changed after the fork's bootstrap,
authorization, and deployment boundaries are understood and tested.

## Current status

This fork is **not ready for production deployment**.

GitHub Actions are disabled at the repository level during the initial safety
review. The inherited deployment and desktop-release workflows are archived in
`.github/workflows-disabled`; they are retained for reference but cannot run
from that location. The only proposed active workflow uses read-only repository
permissions, does not reference repository secrets, and runs lint and typecheck.

Before any public or production deployment, the fork still needs:

- A reproducible clean bootstrap for the database, authentication hooks, and
  storage buckets and policies.
- Owner/member authorization tests and fixes for team administration and
  destructive operations.
- An explicit managed-versus-self-hosted Supabase decision, including upload
  routing and backup/restore procedures.
- A one-region service topology, resource sizing, environment validation, and
  feature flags for optional banking and AI integrations.
- A branding, source-link, attribution, and license-language review.

Until those gates are complete, do not expose the application to untrusted
users or production data.
