import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** Node-only by naming convention: Workers has no filesystem to read the docs from.
 *
 *  The release workflow publishes `X.Y.Z`, `X.Y` and `X` for each tag, so a doc that
 *  names an older minor keeps working while silently serving a release without the
 *  newer fixes. Every published tag a doc names must therefore match package.json:
 *  the full version, its minor line, or its major. */

const ROOT = new URL('../', import.meta.url);
const IMAGE = 'ghcr.io/akmofficial/commit-relay:';
const SKIP_DIRS = new Set(['node_modules', '.git', '.wrangler', 'tmp', 'dist', 'coverage']);
// The changelog records past releases by design.
const SKIP_FILES = new Set(['CHANGELOG.md']);
const TEXT_FILE = /(\.(md|ya?ml|json|jsonc|toml)|(^|\/)Dockerfile)$/;

function docFiles(dir = ''): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(new URL(dir || '.', ROOT), { withFileTypes: true })) {
    const path = `${dir}${entry.name}`;
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) files.push(...docFiles(`${path}/`));
    } else if (TEXT_FILE.test(path) && !SKIP_FILES.has(path)) {
      files.push(path);
    }
  }
  return files;
}

function versionedTags(): Array<{ where: string; tag: string }> {
  const found: Array<{ where: string; tag: string }> = [];
  for (const path of docFiles()) {
    const lines = readFileSync(new URL(path, ROOT), 'utf8').split('\n');
    lines.forEach((line, index) => {
      for (const match of line.matchAll(/ghcr\.io\/akmofficial\/commit-relay:([^\s`'")@]+)/gi)) {
        const tag = match[1] ?? '';
        // A digit (or v + digit) is a version; sha-*, latest and <placeholders> are not.
        if (/^v?\d/.test(tag)) found.push({ where: `${path}:${index + 1}`, tag });
      }
    });
  }
  return found;
}

describe(`${IMAGE}<version> in the docs`, () => {
  const { version } = JSON.parse(readFileSync(new URL('package.json', ROOT), 'utf8')) as {
    version: string;
  };
  const [major, minor] = version.split('.');
  // metadata-action publishes only the full version for a prerelease (X.Y.Z-rc.N).
  const allowed = version.includes('-') ? [version] : [version, `${major}.${minor}`, `${major}`];

  it('is found at all, so the check cannot pass by matching nothing', () => {
    expect(versionedTags().length).toBeGreaterThan(0);
  });

  it(`names the current release (${allowed.join(', ')})`, () => {
    const stale = versionedTags().filter(({ tag }) => !allowed.includes(tag));
    expect(stale.map(({ where, tag }) => `${where} uses :${tag}`)).toEqual([]);
  });
});
