// src/render/message.ts
// PLATFORM-PURE. No hono, no node:*, no cloudflare:*, no Buffer.
import { byteLength, contentBytes } from '../core/bytes.ts';
import { clipHtmlToBytes } from './truncate.ts';
import { sanitizeText } from '../security/sanitize.ts';
import { S } from './strings.ts';
import type { RefKind, RollupKind } from '../core/types.ts';
import {
  ContentUnrenderableError,
  UNAVAILABLE,
  anchor,
  assembleDocument,
  fitsContent,
  pair,
  plain,
  refLabel,
  renderMessageBody,
  withLinkBelow,
  type RenderLimits,
} from './table.ts';

export interface CommitView {
  repoFullName: string;
  refKind: RefKind;
  refName: string;
  author: string;
  fileCount: number | null;
  additions: number | null;
  deletions: number | null;
  message: string;
  commitUrl: string | null;
}

export function buildCommitTable(v: CommitView, lim: RenderLimits): string {
  const changes =
    v.additions === null || v.deletions === null
      ? UNAVAILABLE
      : `+${v.additions} / -${v.deletions}`;

  // Payload-derived (added + removed + modified), so it is only ever null on a
  // shape surprise. files[] is never read: the stats call sends ?per_page=1.
  const files = v.fileCount === null ? UNAVAILABLE : `${v.fileCount}`;

  const rows =
    pair(S.repository, plain(v.repoFullName)) +
    pair(refLabel(v.refKind), plain(v.refName)) +
    pair(S.author, plain(v.author)) +
    pair(S.files, files) +
    pair(S.changes, changes);

  const frame = (bodyHtml: string): string => assembleDocument(rows, S.commitMessage, bodyHtml);
  const link = anchor(v.commitUrl, S.viewCommit, lim.webOrigin).trim();

  // 1. Full body, then on its own line the link to the commit: the one
  //    clickable thing in the message, as the rollup already has. An empty
  //    message leaves the link alone in the cell.
  const body = renderMessageBody(v.message, lim.bodyMaxCodePoints);
  const full = frame(withLinkBelow(body, link));
  if (fitsContent(full, lim.contentMaxBytes)) return full;

  // 2. Subject line plus the same link.
  const subject = renderMessageBody(
    sanitizeText(v.message).split('\n', 1)[0] ?? '',
    lim.bodyMaxCodePoints,
  );
  const short = frame(withLinkBelow(subject, link));
  if (fitsContent(short, lim.contentMaxBytes)) return short;

  // 3. Hard clip. A single-line 20 KB subject is legal in git, so level 2
  //    is not a guarantee. Search by envelope size so JSON quoting cannot overshoot.
  let lo = 0;
  let hi = byteLength(subject);
  let clipped: string | null = null;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const candidate = frame(withLinkBelow(clipHtmlToBytes(subject, mid), link));
    if (fitsContent(candidate, lim.contentMaxBytes)) {
      clipped = candidate;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (clipped !== null) return clipped;

  const bare = frame(link);
  if (!fitsContent(bare, lim.contentMaxBytes)) {
    throw new ContentUnrenderableError(contentBytes(bare), lim.contentMaxBytes);
  }
  return bare;
}

/** Why a rollup was sent. Selects the row-5 label and nothing else. */
export interface RollupView {
  kind: RollupKind;
  repoFullName: string;
  refKind: RefKind;
  refName: string;
  fileCount: number | null;
  authors: string[];
  /** First line of the head commit's message; null leaves the row out. */
  headSubject: string | null;
  compareUrl: string | null;
  /** The pushed head. A force push links here instead of the comparison. */
  headCommitUrl: string | null;
}

/** Exhaustive by type: a new RollupKind will not compile without a string. */
const ROLLUP_LABEL: Record<RollupKind, string> = {
  cap: S.rollupCap,
  branch_create: S.rollupBranchCreate,
  forced: S.rollupForced,
};

export function buildRollupTable(r: RollupView, lim: RenderLimits): string {
  // A force push has no meaningful before...after: after a history rewrite the
  // comparison shares no commits (GitHub shows "no common ancestor"), commits[]
  // lists the whole new history, and the old tip may hold what the rewrite purged.
  // The webhook carries no parent SHAs to tell a rewrite from a rebase, so every
  // force push links the new head and reports no file count.
  const forced = r.kind === 'forced';
  const link = (
    forced
      ? anchor(r.headCommitUrl, S.viewLatestCommit, lim.webOrigin)
      : anchor(r.compareUrl, S.viewComparison, lim.webOrigin)
  ).trim();
  const fileCount = forced ? null : r.fileCount;

  // Changes is always N/A here: the compare endpoint's commits[] carries
  // no per-commit stats, and fetching them is the subrequest cost the cap avoids.
  // The head's subject line sits right under the ref, so a rollup still says
  // what the push is even though no commit is posted on its own.
  const subject =
    r.headSubject === null ? '' : renderMessageBody(r.headSubject, lim.bodyMaxCodePoints);
  const rowsFor = (withSubject: boolean): string =>
    pair(S.repository, plain(r.repoFullName)) +
    pair(refLabel(r.refKind), plain(r.refName)) +
    (withSubject && subject !== '' ? pair(S.latestCommit, subject) : '') +
    pair(S.files, fileCount === null ? UNAVAILABLE : `${fileCount}`) +
    pair(S.changes, UNAVAILABLE);

  const distinctAuthors = [...new Set(r.authors.map((name) => plain(name)))];
  const authors =
    distinctAuthors.length <= 5
      ? distinctAuthors.join(', ')
      : `${distinctAuthors.slice(0, 5).join(', ')}, +${distinctAuthors.length - 5} more`;

  const withAuthors = withLinkBelow(`${S.commitsNotShown}<br>${S.authors}: ${authors}`, link);
  const bare = withLinkBelow(S.commitsNotShown, link);

  // Degrade in order: drop the author list, then the subject row. Besides the
  // force-push link and Files row above, the label is the only per-kind
  // difference; no free-text label ever reaches the renderer. No count of any
  // kind: commits[] is capped at 2048 with an oversized payload never
  // delivered, so any figure here would be a floor.
  const levels: ReadonlyArray<readonly [boolean, string]> = [
    [true, withAuthors],
    [true, bare],
    [false, bare],
  ];
  let html = '';
  for (const [withSubject, footer] of levels) {
    html = assembleDocument(rowsFor(withSubject), ROLLUP_LABEL[r.kind], footer);
    if (fitsContent(html, lim.contentMaxBytes)) break;
  }

  // No further level: clipping the assembled document would leave tags
  // unclosed, and the rule is to drop rather than post malformed HTML.
  if (!fitsContent(html, lim.contentMaxBytes)) {
    throw new ContentUnrenderableError(contentBytes(html), lim.contentMaxBytes);
  }

  return html;
}

