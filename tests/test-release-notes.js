/**
 * Release notes come from CHANGELOG.md (scripts/release-notes.mjs). The
 * Release workflow and the CI changelog guard both depend on this.
 */
import { readFileSync } from 'node:fs';
import { notesFor } from '../scripts/release-notes.mjs';

let passed = 0;
let failed = 0;
function assert(cond, msg) {
  if (cond) { passed++; console.log(`  ✓ ${msg}`); }
  else { failed++; console.log(`  ✗ ${msg}`); }
}

const sample = `# Changelog

## [Unreleased]
- not yet

## [1.2.0] - 2026-12-10
### Added
- table settings

## [1.1.0] - 2026-12-02
- official rules
`;

console.log('\nnotesFor');
assert(notesFor(sample, '1.2.0') === '### Added\n- table settings', 'a middle section, heading excluded');
assert(notesFor(sample, '1.1.0') === '- official rules', 'the last section runs to the end of the file');
assert(notesFor(sample, '1.3.0') === null, 'a missing version is null');
assert(notesFor(sample, '1.2') === null, 'a version prefix does not match 1.2.0');
assert(notesFor('## [1.0.0] - x\n\n## [0.9.0]\n- y', '1.0.0') === null, 'an empty section is null');
assert(notesFor(sample, 'Unreleased') === '- not yet', 'Unreleased can be read too');

console.log('\nthis repository');
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const changelog = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
assert(!!notesFor(changelog, pkg.version), `CHANGELOG.md has notes for the current version ${pkg.version}`);
for (const v of ['1.0.0', '0.1.0']) assert(!!notesFor(changelog, v), `CHANGELOG.md has notes for ${v}`);

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
