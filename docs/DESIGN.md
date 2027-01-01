# Design decisions

This file lists the decisions in commit-relay that look odd, or look like bugs, until
you know why they were made. Each section states the decision, the reason, and where it
lives in the code. If you want to change one of these, open an issue first and say which
reason no longer holds. The enforced source rules have their own page,
[INVARIANTS.md](./INVARIANTS.md), and are not repeated here.

## The webhook gates run in a fixed order, cheapest reject first

Every `POST` passes through the same ladder, in this order: path and method (`404`),
the per-IP and global rate limit (`429`), the body-size cap (`413`), `Content-Type`
(`415`), then the signature (`401`), whose header must be present and well formed before
the body is read at all. Only after the signature passes does anything read
the event header, answer `ping` (`204`), ignore other events (`204`), parse the JSON
(`400`), check the payload shape (`422`), check the route's own secret (`401`), and
finally filter, route and enqueue (`202`). The order is the point: an unauthenticated
request should cost almost nothing, so the free checks go first and nothing that
allocates per commit or calls out to the network runs before the signature is verified.
The path and rate-limit checks run in a middleware in front of Hono's body limit,
because that middleware buffers a chunked body whole and a flood must never reach that
allocation. On Node, [src/server.ts](../src/server.ts) adds two more gates in front of
all of this: a body without `Content-Length` gets `411`, and the total bytes in flight are
capped, with a separate lane for small bodies and a share per client, so slow or large
uploads cannot refuse ordinary deliveries
([src/http/body-budget.ts](../src/http/body-budget.ts)). Lives in [src/http/webhook.ts](../src/http/webhook.ts)
and [src/http/app.ts](../src/http/app.ts).

Changing it means: anything you move above the signature check runs for every forged
request, and anything that answers differently for a valid and an invalid route before
the route-secret check becomes an oracle an attacker can probe.

## The signature is checked over the raw bytes, before any JSON parse

GitHub signs the exact bytes it sends. The body is read once, through one capped
reader, into a byte array; `X-Hub-Signature-256` is verified against those bytes with
`crypto.subtle.verify`, which is constant-time; and `JSON.parse` runs on the same bytes
afterwards. Parsing first and re-serializing to verify is the classic cause of webhooks
that work locally and fail with `401` in production, because whitespace and key order
do not survive a round trip. The zod payload schema runs only after verification, and
it is lenient on purpose: it checks the fields the relay reads and ignores the rest, so
the day GitHub adds a field, every install keeps working instead of answering `422`.
Lives in [src/security/hmac.ts](../src/security/hmac.ts),
[src/http/webhook.ts](../src/http/webhook.ts) and
[src/github/payload-schema.ts](../src/github/payload-schema.ts).

## Node delivery is at-most-once, and there is no database

On Node, between the `202` and Basecamp's `201` the only copy of a push is process
memory: an in-memory FIFO, bounded by depth and by bytes, with no disk and no external
queue. If the process dies without a clean shutdown (an out-of-memory kill, a crash, a
host failure), what was queued is lost. When the process still gets a chance to log, it
names the lost commit SHAs so a human can press **Redeliver** in GitHub; a SIGKILL
leaves no log at all. A database or a volume would pin the deployment to one
region, add migrations and a table nobody prunes, and still would not cover the case
that actually loses messages: death in the middle of a post. On Workers with a queue
binding, Cloudflare Queues is the durable buffer and retries up to `max_retries: 5`
before dead-lettering. Without a binding, the Worker falls back to `ctx.waitUntil`,
which is at-most-once with a 30-second ceiling and exists only so an unprovisioned
deploy degrades instead of failing. Lives in
[src/queue/adapters/memory-fifo.ts](../src/queue/adapters/memory-fifo.ts),
[src/queue/adapters/cf-queue.ts](../src/queue/adapters/cf-queue.ts) and
[src/queue/adapters/cf-waituntil.ts](../src/queue/adapters/cf-waituntil.ts).

Changing it means: adding persistence is a new product, not a fix. Do not describe the
Node target as durable in docs or issues.

## A possible duplicate line is better than a lost one

When the relay has to choose between maybe posting a line twice and maybe never posting
it, it posts twice. A Basecamp post that times out after the body was sent is retried
once, because it may or may not have landed and the endpoint has no idempotency key. On
Workers, if re-queueing a rate-limited push fails, the original message is retried
rather than acked, even though lines already posted may post again. A duplicate in a
chat room is visible and harmless; a missing commit is invisible. Lives in
[src/worker.ts](../src/worker.ts) and the `TIMEOUT` row of
[src/basecamp/classify.ts](../src/basecamp/classify.ts).

## Dedup is per process, and a manual Redeliver still gets through

Two bounded in-memory maps prevent repeats. The commit map is keyed on repository, SHA,
bucket and chat, all taken from signed bytes, so the same commit pushed to two branches
posts once; rollups and pull request events have their own keys in the same map. The
delivery map is keyed on `X-GitHub-Delivery`, which GitHub does not sign, so it is
scoped to the verified repository, sized separately so it can never evict commit
entries, and treated only as a hint. It is also outcome-aware: a delivery is skipped
only if it was recorded as `completed`. A `failed` delivery, or one that has fallen out
of the map, is processed again, so the operator's **Redeliver** click works at exactly
the moment they need it. Both maps are LRU with a TTL, so a flood costs dedup accuracy,
not memory. Lives in [src/relay/dedup.ts](../src/relay/dedup.ts),
[src/queue/consumer.ts](../src/queue/consumer.ts) and
[src/queue/adapters/store-memory.ts](../src/queue/adapters/store-memory.ts).

## One push per queue message, posted in order, on one Node replica

A queue message carries a whole push, and the poster walks its commits one at a time, so
commits inside a push always arrive in order. On Workers, `max_batch_size` is `1`
because a single push already uses nearly all of the Free plan's 50 subrequests per
invocation; two pushes in one batch would exceed it. Order across pushes is not
promised on either target: that would need a per-room sequencer with durable state. On
Node, dedup, ordering and the Basecamp pacer all live in one process, so a second
replica posts duplicates, out of order, at twice the intended rate. Set one replica on
the platform ([node-setup.md](./node-setup.md) shows where). Lives in
[wrangler.jsonc](../wrangler.jsonc), [src/relay/poster.ts](../src/relay/poster.ts) and
[src/server.ts](../src/server.ts).

Changing it means: scaling the Node target out is not a config change. It needs shared
state, which is the database this project does not have.

## Rate limits and errors draw on separate budgets

A `429` from Basecamp is the service pacing us correctly, not a failure. Its waits,
taken from `Retry-After`, are charged to `RATELIMIT_WAIT_BUDGET_MS`. Server errors,
network failures and timeouts are charged to `POST_RETRY_BUDGET_MS` with jittered
backoff. Keeping them apart means a busy room does not use up the allowance meant for a
real outage, and an outage does not cut short a legitimate rate-limit wait. When a
budget runs out the push is deferred rather than dropped on the spot: on Workers it is
re-queued from the first unposted commit, and on Node it stays at the head of the FIFO
and is retried after the wait. Both stop after a bounded number of deferrals and then
drop the push with a log line naming what was lost. All waits are `await sleep(ms)`, never a `Date.now()`
difference, because Workers freezes the clock outside I/O. Lives in
[src/basecamp/client.ts](../src/basecamp/client.ts),
[src/basecamp/pacer.ts](../src/basecamp/pacer.ts) and
[src/relay/poster.ts](../src/relay/poster.ts).

## Basecamp status handling is a table, not branching code

How each Basecamp status is handled (retry or not, how often, which budget, log level,
event name) is one data table, `STATUS_TABLE`, plus a few named rows for network errors,
timeouts and spent budgets. A test enumerates the table's keys and fails if a row has no
matching test, so a new status cannot be added without deciding and testing its
behaviour. Unknown `5xx` codes are retried like the others; any other unknown status is
treated as permanent rather than retried forever. `401`, `403` and `404` also flip the
health status, because a rotated key or a removed chatbot otherwise just makes the room
go quiet. Lives in [src/basecamp/classify.ts](../src/basecamp/classify.ts) and
[src/basecamp/classify.test.ts](../src/basecamp/classify.test.ts).

## The dead-letter queue has no reader, and Workers health is per isolate

On Workers, a message that fails five times goes to `commit-relay-dlq`, which
deliberately has no consumer. A reader would need somewhere to put what it reads, and
the messages there are best handled by a human: inspect them, fix the cause, and
redeliver from GitHub. Retention is 24 hours on the Free plan, shorter than GitHub's
3-day redelivery window, so act on a dead letter the same day. Separately, the rate
limiter, both dedup maps and the Basecamp health flag behind `/healthz` live in module
state inside one isolate, and Cloudflare runs many. A failure seen by the queue consumer
may not show on a `/healthz` answered by another isolate, so alert on the log line, not
only on the health check. Lives in [wrangler.jsonc](../wrangler.jsonc) and
[src/worker.ts](../src/worker.ts); the operator view is in
[cloudflare-setup.md](./cloudflare-setup.md).

## `nodejs_compat` stays off, and the compatibility date is pinned

The Worker runs with no compatibility flags, and `compatibility_date` is pinned below the
date from which Cloudflare turns `nodejs_compat` on by default. Everything the shared
code needs (`fetch`, `crypto.subtle`, `TextEncoder`, `URL`) is a global on both
runtimes, so the flag is not needed. Keeping it off is a canary: if any shared module
reaches for a Node built-in, the Worker bundle fails in CI instead of quietly becoming
Node-only. A test in [tests/invariants.test.ts](../tests/invariants.test.ts) fails if the
flag appears. Lives in [wrangler.jsonc](../wrangler.jsonc).

Changing it means: bumping the date past the threshold silently turns the flag on. Do
not bump it without reading the comment in `wrangler.jsonc`.

## Two runtime dependencies: hono and zod

The production dependency tree is exactly `hono` and `zod`, with no transitive
packages, plus `@hono/node-server` as an optional dependency that the Node target needs
and that may depend on nothing but `hono`. Hono hands the handler a standard `Request`,
so the raw signed bytes are easy to get, and it runs unchanged on both targets. Zod turns
a bad configuration into one numbered list of every problem, which is the real
onboarding experience for a self-hosted service. There is no logger package (the
credential most at risk sits inside a URL path, which property-based redaction cannot
reach) and no GitHub SDK (one endpoint is called). CI enforces this with
[scripts/check-deps.mjs](../scripts/check-deps.mjs), run from
[.github/workflows/ci.yml](../.github/workflows/ci.yml).

Changing it means: a new runtime dependency fails CI. Propose it in an issue with the
reason the existing two cannot do the job.

## The type check runs once per platform

There are three TypeScript projects. [tsconfig.workers.json](../tsconfig.workers.json)
has no Node types in scope, [tsconfig.node.json](../tsconfig.node.json) has no Workers
types in scope, and [tsconfig.tests.json](../tsconfig.tests.json) covers tests and
scripts, which neither of the other two includes. Both platform projects compile the
shared code under `src/core`, `src/relay` and `src/render`, so a stray `node:crypto`
import fails the Workers check and a Workers-only type fails the Node check. This is the
only mechanism that keeps the shared code portable, and it is part of why the Node
target is kept at all. CI runs all three; `pnpm typecheck` runs them locally.

## Source rules are enforced by tests

A handful of rules hold the service together: no `===` on a credential, the Basecamp
URL never reaches a log line, every value in HTML is escaped, the body is read once
before any parse, module boundaries, and `nodejs_compat` off. Each one is a test in
[tests/invariants.test.ts](../tests/invariants.test.ts) that runs under both test
pools, so breaking a rule breaks the build. The rules and their reasons are in
[INVARIANTS.md](./INVARIANTS.md).

## Actions are pinned by SHA, and images are attested

Every `uses:` in `.github/workflows` points at a full 40-character commit SHA, with the
version in a comment, and a CI job fails on any reference that is not. A tag can be
moved to point at different code; a SHA cannot. Release images are built for amd64 and
arm64 with an SBOM and full build provenance, and a Sigstore-signed provenance
attestation is pushed to the registry next to the image. Lives in
[.github/workflows/ci.yml](../.github/workflows/ci.yml) and
[.github/workflows/release.yml](../.github/workflows/release.yml).

## Basecamp is the only chat target

There is no Slack, Discord or Teams output, and there will not be. Each of those has its
own markup, its own rate-limit model and its own retry rules; supporting several would
turn the renderer into a template engine and the poster into a scheduler. Slack and
Discord already have good GitHub apps. See the FAQ in the [README](../README.md#faq).

## Shutdown drains the queue inside the platform's kill window

On SIGTERM the Node server first makes `/healthz` answer `503`, so the platform stops
routing traffic. It then stops accepting new connections, and keeps posting from the
FIFO at the normal pace until the queue is empty or `SHUTDOWN_DRAIN_MS` (default 20 s)
runs out. A drain never starts new GitHub calls: pending commits post with `N/A` line
counts, because partial data beats a lost message. Whatever is left is logged by SHA so
it can be redelivered by hand. A hard timer exits at `SHUTDOWN_DRAIN_MS` plus 5 s,
and that total must fit inside the platform's SIGTERM-to-SIGKILL window: the server
warns at boot when it can see the window and it is too short, and config validation
rejects a drain shorter than one Basecamp post timeout. `docker stop` waits only 10 s by
default, so use `docker stop -t 30`. Lives in [src/server.ts](../src/server.ts) and
[src/lifecycle.ts](../src/lifecycle.ts); operator notes are in
[node-setup.md](./node-setup.md).

Changing it means: a drain longer than the kill window is cut off by SIGKILL, and the
log never says what was lost.
