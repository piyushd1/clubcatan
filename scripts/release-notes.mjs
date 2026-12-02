#!/usr/bin/env node
/**
 * Print the CHANGELOG.md section for one version, for a GitHub Release.
 *
 *   node scripts/release-notes.mjs 1.1.0         # notes for 1.1.0
 *   node scripts/release-notes.mjs               # notes for package.json's version
 *
 * Exits 1 when the changelog has no section for that version, so CI can
 * refuse a version bump that forgot its changelog entry.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** The body of `## [version]`, without the heading; null when absent. */
export function notesFor(changelog, version) {
  const lines = changelog.split('\n');
  const head = new RegExp(`^## \\[${version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\](\\s|$)`);
  const start = lines.findIndex((l) => head.test(l));
  if (start === -1) return null;
  let end = lines.findIndex((l, i) => i > start && /^## \[/.test(l));
  if (end === -1) end = lines.length;
  const body = lines.slice(start + 1, end).join('\n').trim();
  return body || null;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = new URL('..', import.meta.url);
  const version = process.argv[2] ?? JSON.parse(readFileSync(new URL('package.json', root), 'utf8')).version;
  const notes = notesFor(readFileSync(new URL('CHANGELOG.md', root), 'utf8'), version);
  if (!notes) {
    console.error(`CHANGELOG.md has no section for ${version}. Add "## [${version}] - YYYY-MM-DD" with its notes.`);
    process.exit(1);
  }
  console.log(notes);
}
