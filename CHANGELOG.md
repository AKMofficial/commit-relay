# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- On a public repository, a review from someone GitHub does not report as an owner,
  member or collaborator is marked **(outside reviewer)**. Anyone can approve a pull
  request there, and the line used to look the same as a maintainer's approval.

### Fixed

- With a branch list narrower than `**`, such as `BRANCHES=main`, commits pushed to
  an unlisted branch first never posted, even when they reached a listed one. Now
  they post at that point. If you list several branches, a commit that moves between
  them can post again after a restart, after the 72-hour dedup window, or on Workers.
- Without line stats (no `GITHUB_TOKEN`), any commit whose subject started with
  `Merge ` was taken for a merge and never posted. Only the subjects git and GitHub
  generate for a merge count now.

## [0.3.0] - 2027-01-01

### Security

- Node and Docker: request bodies that arrive slowly can no longer use up the memory
  budget that real deliveries need. Small bodies have their own share, one client can
  hold only part of it, a request without a well-formed signature is refused before
  its body is read, and an upload must finish in 15 seconds (was 60; GitHub gives up
  after 10).
- Requests without a well-formed signature no longer count against the rate limit of
  signed deliveries from the same address. This mattered behind a proxy with
  `TRUSTED_PROXY_HOPS` left at `0`. **On Railway, Fly, Render or behind your own
  reverse proxy, set it to `1`**; the service now logs `warn xff_ignored` when it
  looks wrong, and the docs say so for each platform.
- A body sent in very small pieces no longer uses much more memory than its size.
- Log lines stay valid JSON whatever text they carry, a refused oversized upload no
  longer writes one line per request, and masking a JWT takes linear time.
- Masking a credential in a commit message or title no longer breaks the GitHub link
  below it, and the size limit is checked after masking.
- A branch named with a character that only looks like `K`, `;` or a backtick no
  longer matches an allowlist entry written with the real one.
- hono 4.13.28 (from 4.13.18). Of the advisories fixed in between, none reaches
  commit-relay: they are in the AWS Lambda adapters, `validator()`, `mount()`,
  `except()`, `TrieRouter`, JSX streaming, routes with a regexp parameter, and
  streamed `GET` bodies, none of which it uses.
- @hono/node-server 2.1.13 (from 2.1.11), Node and Docker targets only. A `Host`
  header that could carry a path, and a request path with an encoded dot segment
  (`%2e`), are now refused. This matters when a reverse proxy in front of
  commit-relay blocks paths such as `/health/detail` (GHSA-9p9w-j23h-x3px,
  GHSA-2qhq-466j-6xf6).
- Development dependencies only, none of which ship in the image or the Worker:
  ws 8.23.4 under miniflare (GHSA-8862-65x6-997w, GHSA-25qv-j4h4-x525) and
  minimatch 11.0.23 under eslint.

### Removed

- `railway.json`. Railway's cutoff for reading it was 2027-01-01. **If you deploy on
  Railway, set these in the dashboard before your next deploy**, or the drain falls
  back to 0 seconds and every redeploy loses queued messages: the variables
  `RAILWAY_DEPLOYMENT_DRAINING_SECONDS=30` and `RAILWAY_DEPLOYMENT_OVERLAP_SECONDS=0`,
  the Dockerfile builder with path `Dockerfile`, the `/healthz` health check with a
  30 s timeout, restart on failure with 10 retries, one replica and Serverless off (see
  [Node and Docker](docs/node-setup.md#railway)).

### Fixed

- The Node boot check for the drain window now reads
  `RAILWAY_DEPLOYMENT_DRAINING_SECONDS`, the service variable Railway documents.
  It used to read `RAILWAY_DRAINING_SECONDS`, which Railway never sets, so every
  Railway boot logged `drain_budget_unverified` even when the window was correct.
- The Docker quick start in the README and the Node runbook named the `0.1` image,
  which stopped receiving releases when 0.2.0 came out. They now name the current
  one, and a test fails when a doc names an image tag that does not match
  `package.json`.
- A job that throws while being posted now counts as a dropped message: it logs
  `consumer_exception` as before, and also `jobs_dropped`, and `/healthz` answers
  `503 recent_drops`. Before, `/healthz` stayed `200` while the message was lost.
  Affects Node and Workers without a queue binding; with Cloudflare Queues the
  message was already retried.

### Changed

- Contributors: lint is type-aware (`recommendedTypeChecked`) and fails on any
  warning, so an unawaited promise no longer passes CI. Source comments now give
  their reason in words instead of citing an unpublished document.

### Documentation

- New [design decisions](docs/DESIGN.md) page: the choices that look like bugs until
  you know why they were made.
- The README says how to get told when the room goes quiet: an uptime monitor on
  `/healthz`, plus a Workers Logs alert on `basecamp_terminal` on Cloudflare.
- The Railway section of [Node and Docker](docs/node-setup.md#railway) now sets the
  service up from the dashboard instead of `railway.json`.

## [0.2.1] - 2026-12-18

### Security

- The container image runs Node 24.24.0 (from 24.22.1), which carries the
  Node.js November and December 2026 security releases (24.22.3 and 24.24.0):
  high-severity fixes in HTTP/2 stream and buffer handling, TLS renegotiation,
  resumption and server identity checks, and public PEM parsing. The Workers
  target does not run Node and is unaffected.
- @hono/node-server 2.1.11 (from 2.1.8), Node and Docker targets only. It fixes
  request body recovery after a client disconnect. Its two advisories,
  GHSA-8wcc-wqxr-28qp and GHSA-qhm2-7mpr-ghjp, need WebSocket support, which
  commit-relay does not enable.
- Development dependencies only, none of which ship in the image or the Worker:
  cross-spawn 7.1.2 via eslint (GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh,
  GHSA-w3gc-668g-rf8f, all Windows-only), minimatch 11.0.10
  (GHSA-3924-r96c-gp9w), and overrides for vite 7.3.8 under vitest
  (GHSA-p4f5-76q4-ffq7, a network-exposed dev server; tests never start one)
  and ws 8.23.2 under miniflare (GHSA-37g9-w4hg-h9qr).

## [0.2.0] - 2026-11-28

### Changed

- Pushing a new branch now posts each of its new commits with its message, like
  any other push. Before, every new branch became a "New branch created" summary
  with no commit message at all. A new branch still becomes one summary when it
  has no commits of its own (cut from an existing commit) or goes over
  `MAX_COMMITS_PER_PUSH`.
- Every summary (force push, over the cap, empty new branch) now has a
  **Latest commit** row with the head commit's subject line, clipped to 200
  characters, so it says what the push is. The row is dropped before the
  message is, if a tight `CONTENT_MAX_BYTES` leaves no room for it. Jobs
  queued before this release render without the row.

### Security

- hono 4.13.18 (from 4.13.17). Of its four advisories, one reaches
  commit-relay: GHSA-39q9-qp46-w8xg, where `bodyLimit()` kept one object per
  transfer chunk, so a body within `MAX_BODY_BYTES` sent in tiny chunks could
  use far more memory than its size. The webhook route runs `bodyLimit()` after
  the path check and rate limit but before HMAC verification, so this was
  reachable without the secret, capped by `RATE_LIMIT_PER_MINUTE`. The other
  three are in `validator()`, `mount()` and `serveStatic()`, which
  commit-relay does not use.
- @hono/node-server 2.1.8 (from 2.1.6), Node and Docker targets only. 2.1.7
  fixes GHSA-fj57-4f93-cfw6 in `serveStatic()`, which commit-relay does not
  use; 2.1.8 fixes response streaming when a client disconnects early.

## [0.1.2] - 2026-11-17

### Security

- hono 4.13.16 (from 4.13.13), which fixes five advisories. Four are in features
  commit-relay does not use (`csrf()`, `mount()`, the `css` helper,
  `validator('form')`). The fifth, GHSA-h7mg-cq63-vhpq, is in the default router:
  a path holding an encoded line terminator skipped wildcard routes. Here that
  request already ended in the bodiless 404 and never reached the webhook handler.
- @hono/node-server 2.1.6 (from 2.1.5), Node and Docker targets only. A request
  path with a raw backslash is now refused with 400 rather than read as `/`
  (GHSA-jpvv-r467-5p4w), which matters when a reverse proxy in front of
  commit-relay blocks paths such as `/health/detail`. GHSA-qv5m-9pm6-hqp3 needs
  WebSocket support, which commit-relay does not enable.
- zod 4.6.7 (from 4.6.5) for GHSA-mrhx-c7xc-m3w5, memory exhaustion while
  validating oversized arrays. Exposure was limited: webhook payloads reach zod
  only after HMAC verification, and every payload array has a `.max()` cap.

## [0.1.1] - 2026-10-23

### Security

- The container image runs Node 24.22.1 (from 24.21.0), which carries the Node.js
  October 2026 security release: four high-severity fixes covering TLS server
  identity checks for non-canonical IP hosts, a Brotli decoder overflow, and DNS
  name truncation at a NUL byte. The Workers target does not run Node and is
  unaffected.

## [0.1.0] - 2026-10-16

First public release.

### Added

- GitHub `push`, `pull_request` and `pull_request_review` webhook receiver:
  HMAC-SHA256 verification over the raw unparsed request bytes using
  `crypto.subtle.verify`, with a `sha256=<64 hex>` shape gate and no bypass at
  any log level.
- One Basecamp Campfire chat line per commit, rendered as a six-row HTML table:
  repository, author, file count, `+/- ` line counts, branch, and the complete
  commit message, followed after a blank line by a single link to the commit on
  GitHub. Commit messages up to `COMMIT_BODY_MAX_CHARS` (default 4000) fit within
  `CONTENT_MAX_BYTES` (default 32768) without clipping.
- A force push links to the new head commit, and its Files row reads N/A, since
  the old and rewritten history share no commits to compare.
- The same table for a pull request opened, merged, closed, reopened, marked
  ready for review, or reviewed. Line counts come from the payload, so a pull
  request costs no GitHub API call. Routed by base branch, with `PR_ACTIONS`,
  `PR_REVIEWS` and `PR_SKIP_DRAFTS`.
- Per-commit `+/-` line counts from one GitHub REST call per commit, read against
  a hard byte budget and degraded to an empty cell rather than failing the message.
- Noise filters, on by default: non-distinct commits, merge commits, bot authors,
  tag pushes, and branch create or delete.
- Text safety: control-character and bidi stripping, NFC normalisation, code-point
  truncation, HTML escaping of every payload-derived value, and `https:`-plus-origin
  validation on every rendered link.
- Routing: multiple repositories to multiple Campfire chats, with per-route branch
  glob filters, per-route GitHub token variables, and per-route webhook secrets,
  configured through `ROUTES` as one JSON line or `CONFIG_FILE` on Node.
- Delivery: bounded in-memory queue on the Node target, Cloudflare Queues with a
  dead-letter queue on the Workers target, jittered capped backoff, and dedup on
  `(repo, sha, bucketId, chatId)`. On Workers, a failed re-enqueue of a deferred
  job logs `error queue_resend_failed` and retries the message; on Node, a crash or
  shutdown logs `jobs_lost` with the queued shas and delivery ids.
- Cloudflare Workers target and a Node 24 + Docker target from one platform-pure
  core, kept portable by two typecheck configurations. A Deploy to Cloudflare
  button that asks for three values (`BASECAMP_LINES_URL`, `GITHUB_WEBHOOK_SECRET`,
  `GITHUB_TOKEN`), and a `railway.json` with `overlapSeconds` 0 so a redeploy never
  runs two processes at once.
- `/healthz` with optional token gating, reporting queue and delivery gauges and
  turning unhealthy on a terminal Basecamp status or recent drops. Basecamp health
  is tracked per room, and the next successful post to a room clears its terminal
  status. NDJSON structured logs with shape-based secret redaction applied to the
  serialized line.
- Backpressure and abuse limits: request body limit, in-flight byte semaphore,
  maximum commits per push, queue depth and byte ceilings, outbound timeouts, and
  per-IP plus global token buckets. Both tokens are refunded once a delivery passes
  HMAC, so `RATE_LIMIT_PER_MINUTE` only charges requests that fail verification.

### Security

- Config validation rejects: a chatbot key (flat, decoded from
  `BASECAMP_LINES_URL`, inline, or via `chatbotKeyEnv`) outside `[A-Za-z0-9_-]+`; a
  `REPO_ALLOWLIST` that is set but lists nothing (such as `,`), while unset allows
  every repo; a route that an earlier route always shadows, naming both; a route's
  `webhookSecretEnv` value over 1024 characters or equal to `GITHUB_WEBHOOK_SECRET`
  or another route's secret; a route's `githubApiBase` carrying credentials.
- The per-IP webhook rate limit keys IPv6 clients by their `/64` prefix, so one
  host rotating addresses in its prefix shares one bucket.
- Trusted private peers for forwarded-header handling include `100.64.0.0/10`,
  `169.254.0.0/16`, `fe80::/10` and an exact `fc00::/7` check.
- Outbound calls to Basecamp and GitHub do not follow redirects. A 3xx from
  Basecamp is a fatal post; from GitHub it yields empty line stats, not retried.
- The Basecamp response body is read up to 4 KiB, and a body error after a 201
  does not cause a duplicate post.
- `x-ratelimit` pacing between posts in one push draws on
  `RATELIMIT_WAIT_BUDGET_MS`; once spent, only the static interval applies.
- With invalid config, `/health/detail` refuses a `HEALTH_TOKEN` that fails the
  16-256 printable-ASCII rule.
- `rate_limited`, `webhook_bad_content_type`, `xff_hops_mismatch` and
  `health_detail_unauthorized` log lines are throttled to one per event per 60 s.
- Queued push jobs with `resumeAtSeq` beyond the commit count are rejected.
- Delivery-id dedup is scoped to the repository, so a sender on one route cannot
  mark another route's delivery completed.
- On Workers, queue messages consumed while the config is invalid are retried every
  5 minutes and reach the DLQ instead of being acked and lost.
- A 401 from GitHub on a request that carried a token logs
  `error github_token_rejected`, once per repo per hour.
- Supply-chain hardening: pnpm `minimumReleaseAge` 7 days, `trustPolicy`
  no-downgrade, `blockExoticSubdeps`, a 7-day Dependabot cooldown, a
  dependency-review CI job, and gitleaks scanning test files with only the
  invented test credentials allowlisted. Release images are multi-arch
  (amd64, arm64) with SBOM and signed SLSA build provenance.

## Public API surface

What counts as a breaking change, so nobody has to guess:

| Surface | Change class |
|---|---|
| An environment variable's name or meaning | Renaming or removing → **major**. Adding one with a safe default → **minor**. |
| An HTTP route or its status codes | Changing → **major**. |
| The container's runtime interface (entrypoint, port, user, healthcheck path) | Changing → **major**. |
| A `wrangler.jsonc` binding name (`COMMITS`, the DLQ) | Renaming → **major**; an operator's provisioned resources break. |
| The rendered table's row order or layout | **Minor**: it is output, not API. |
| A default value changing | **Minor**, and always called out under `Changed`. |

[Unreleased]: https://github.com/AKMofficial/commit-relay/compare/v0.3.0...HEAD
[0.3.0]: https://github.com/AKMofficial/commit-relay/compare/v0.2.1...v0.3.0
[0.2.1]: https://github.com/AKMofficial/commit-relay/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/AKMofficial/commit-relay/compare/v0.1.2...v0.2.0
[0.1.2]: https://github.com/AKMofficial/commit-relay/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/AKMofficial/commit-relay/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/AKMofficial/commit-relay/releases/tag/v0.1.0
