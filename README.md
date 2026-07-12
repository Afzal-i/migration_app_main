# Zendesk Migration App

This is the backend-enabled version of the migration tool focused on
Zendesk-to-Zendesk with a local export-bundle-first workflow.

## What is included

- frontend setup screen for source and destination Zendesk credentials
- destination ticket field loading for the source-reference field selector
- local Node.js backend with JSON-based run persistence
- migration run creation and progress polling
- local export bundle creation before import
- exported tickets, users, organizations, and attachments stored on local disk
- import flow that reads from the saved local bundle
- ticket import flow using Zendesk ticket imports
- comment import support
- attachment download and re-upload support
- duplicate detection using `external_id`

## Current limitations

- update/retry/resume actions are visible in UI but not wired yet
- assignee migration is not wired yet
- organization creation is basic
- user creation falls back to placeholder emails when the source user has no email
- duplicate strategy `update` is safety-skipped in this version
- this version has not been tested against live credentials inside this workspace

## Bundle location

Migration bundles are stored locally under:

```text
data/bundles/<run-id>/
```

They contain:

- `manifest.json`
- `tickets.json`
- `users.json`
- `organizations.json`
- `attachments/`
- `checkpoints/`
- `results/`

## Run

From this folder:

```bash
node server.js
```

Then open:

```text
http://localhost:3030
```

Do not open `public/index.html` directly with `file://`.
The UI needs the Node server running because all validation and migration calls
go through `/api/...` endpoints.
