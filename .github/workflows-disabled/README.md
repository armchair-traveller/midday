# Archived upstream workflows

These files preserve the deployment and release workflows inherited from
`midday-ai/midday` at commit
`51587319f26a0ffaa9dfccab1920373cb65689b7`.

They are deliberately stored outside `.github/workflows`, so GitHub Actions
cannot execute them. They depend on upstream infrastructure, third-party
runners, deployment credentials, and release permissions that are not part of
this fork's safe baseline.

Do not move a workflow back into `.github/workflows` until its permissions,
secrets, runners, deployment targets, and fork-specific behavior have been
reviewed.
