# Authorization boundary

Midday has two team roles: `owner` and `member`. There is no separate admin
role. Authorization decisions must use live primary-database membership; cache
entries and a user's remembered active team are routing hints, not authority.

## Permission matrix

| Capability | Owner | Member | Notes |
| --- | --- | --- | --- |
| Read and update ordinary team data | Yes | Yes | Transactions, documents, customers, invoices, trackers, tags, reports, and inbox items remain collaborative. |
| Team settings and deletion | Yes | No | Includes base currency, exports, membership, invitations, and role changes. |
| API keys | Yes | No | Listing is sensitive because keys govern machine access. |
| OAuth application administration | Yes | No | Consent approval also requires an owner of the selected active team. |
| App installation, credentials, and disconnect | Yes | No | Member-readable app state is redacted. |
| Bank connection lifecycle and raw connection reads | Yes | No | The current connection response contains provider material; reconnect and manual sync are therefore owner operations. Bank-account data remains collaborative. |
| Accounting and inbox-provider connect/disconnect | Yes | No | Sync/status reads may remain collaborative when they do not disclose credentials. |
| Invoice payment-provider connect/disconnect/refund | Yes | No | Ordinary invoice creation and updates remain collaborative. |
| Profile, team switching, and leaving a team | Self | Self | A user cannot leave if doing so would strand a team without an owner. |
| Bot/platform identity linking | Yes | No | Current linking can create or modify team app state, so it is owner-governed. |
| Signed provider callbacks and webhooks | System | System | State, signature/secret, expiry, owner membership, and team binding are revalidated before side effects. |

## Credential rules

- Browser JWT, OAuth access token, and API-key requests all revalidate active
  membership on the primary database.
- OAuth and API-key requests are fixed to the credential's team. They cannot
  select another team through a user's active-team preference.
- File keys are user- and team-bound, expire after 24 hours, and revalidate
  live membership on every request. Removing a member revokes existing file
  keys immediately.
- Internal procedures require `x-internal-key`; a browser owner is the only
  non-system alternative where explicitly supported.
- Cached positive membership results must never authorize a request.

## Cross-team invariants

- Every caller-controlled entity ID is paired with the authenticated `teamId`
  in reads, updates, deletes, upserts, and conflict predicates.
- Foreign references (customers, templates, projects, assignees, tags,
  recurring series, transactions, and inbox accounts) are validated before
  writes or jobs are triggered.
- Storage paths use strict segment validation at API and service-role worker
  boundaries. Paths must start with the caller's team and cannot contain empty,
  control, dot, encoded-dot, slash, or backslash segments.
- Worker payloads carry `teamId` and repeat authorization-sensitive ownership
  checks before privileged database or storage operations.
- Member removal, role changes, team leaving, and account deletion serialize
  through a parent-team row write. At higher transaction isolation, a
  concurrent stale mutation fails with a serialization error. A deferred
  database trigger rejects any surviving team with no owner.

## Database policies

The `public` schema is fail-closed for PostgREST. Migration 0039 removes every
legacy public-schema policy and every table-, sequence-, column-, and
function-level grant to `PUBLIC`, `authenticated`, and `anon`, enables RLS on
every application table, and changes the migration role's default table,
sequence, and function privileges to deny those browser roles. It also removes
browser schema-creation rights. The repository has no audited browser RPC, so
public functions are fail-closed; `authenticated` gets only
`private.is_team_member(uuid)` for policy evaluation.

The only direct table grants rebuilt afterward are authenticated `SELECT` on
the five verified dashboard Realtime/direct-read consumers:

- `customers`, `documents`, `inbox`, and `transactions` require live
  membership in the row's `team_id`;
- `activities` requires both live team membership and `user_id = auth.uid()`.

There are no browser table-write grants. Team governance, membership reads and
writes, ordinary application mutations, credentials, invitations, and internal
state all go through the server API/database role. In particular, `teams`,
`users_on_team`, `api_keys`, OAuth tables, app and bank credentials, inbox
accounts, platform identities/link tokens, notification batches, and
`user_invites` have no browser-role policy or grant.

Membership identity (`id`, `user_id`, `team_id`) remains immutable;
`(user_id, team_id)` is unique; `role` is required; and the deferred database
invariant prevents a surviving team from losing its last owner.

Invitation listing, creation, acceptance, decline, and deletion therefore go
through the server API. Accepting an invitation still locks and validates the
invite through the primary database role before creating the membership and
deleting the invite; no direct PostgREST self-service grant is required.

The primary API role must own the application tables or have `BYPASSRLS`, and
the Supabase `service_role` keeps its existing explicit privileges. Deployments
using a different server role must grant it the required table privileges and
RLS bypass explicitly. Application authorization checks, credential
redaction, and the database owner-preservation trigger remain required.

## Applying migration 0039

For an existing database, apply
`packages/db/migrations/0039_harden_team_authorization.sql` before pushing the
new schema. The migration takes access-exclusive locks on team governance
tables, takes the locks required to replace all public-schema ACLs and policies,
uses a 10-second lock timeout, removes duplicate memberships, and fails closed
if any legacy team has no owner. Run it in a maintenance window with
`psql -v ON_ERROR_STOP=1`.

Run the migration as the same database role that creates future schema objects
so its `ALTER DEFAULT PRIVILEGES` statements cover later tables, sequences, and
functions.
The change intentionally breaks any undocumented browser `.from(...)` access:
the repository inventory found only the five allowlisted read consumers above.
Storage bucket access is separate and continues to use Supabase Storage
policies.

For a fresh test database, `bun run test:e2e:setup` creates the schema first and
then applies the idempotent migration to install security-definer helpers and
owner-invariant triggers that schema push cannot express.

Deployment remains blocked until the migration succeeds and the authorization
tests pass against the target database. A failed owner preflight requires an
operator to assign an explicit owner; the migration does not guess.
