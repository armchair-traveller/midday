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
license notices, attribution, and corresponding source. Fork-specific changes
are developed on focused feature branches and integrated through
`self-hosted`.

## Current status

This fork is **not ready for production deployment**.

GitHub Actions are disabled at the repository level during the initial safety
review. The inherited deployment and desktop-release workflows are archived in
`.github/workflows-disabled`; they are retained for reference but cannot run
from that location. The only proposed active workflow uses read-only repository
permissions, does not reference repository secrets, and runs lint, typecheck,
unit tests, a clean PG14/Supabase bootstrap, and a database backup/restore
drill.

The shutdown-era registration cutoff and user-facing messaging have been
removed on the current feature branch. Billing and checkout are hard-disabled:
the API procedures always reject, the Polar webhook is not mounted, and Polar
is omitted from readiness probes. The dashboard and website expose a visible
link to this fork's corresponding source.

The current feature stack also includes owner/member authorization boundaries,
an ordered clean-install database baseline, an Auth-to-application-user hook,
team-scoped Storage buckets and policies, self-host-compatible upload routing,
and tested database backup/restore tooling. These artifacts pass the complete
disposable bootstrap and restore drill locally; they have not yet been proven
in a real deployment.

This fork does not modify or cancel subscriptions that already exist in an
external provider account. Anyone migrating an existing deployment must audit
and cancel those subscriptions with the provider before using this fork.

Before any public or production deployment, the fork still needs:

- A complete local runtime validation of dashboard, API, worker, Redis, signup,
  team creation, manual transaction import, document upload, and background
  export.
- An explicit managed-versus-fully-self-hosted Supabase choice for the first
  deployment, followed by a recovery drill against that actual target and its
  object store.
- A one-region service topology, resource sizing, environment validation, and
  feature flags for optional banking and AI integrations.
- A branding, source-link, attribution, and license-language review.

Until those gates are complete, do not expose the application to untrusted
users or production data.
