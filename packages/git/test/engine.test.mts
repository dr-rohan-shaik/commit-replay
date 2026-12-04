// Runtime test for the git engine against the sandbox fixture repository.
import { Git } from '../src/index.ts';
import { resolve } from 'node:path';

const fixture = resolve(import.meta.dirname, '../../../fixtures/sandbox');

console.log('— rev-parse HEAD');
const head = await Git.revParse(fixture, 'HEAD');
console.log(' HEAD =', head.slice(0, 10));

console.log('— log (all refs)');
const commits = await Git.log(fixture);
console.log(' commits:', commits.length);
for (const c of commits) {
  console.log(
    `  ${c.shortSha} ${c.parentIds.length >= 2 ? '(merge) ' : ''}${c.message} — ${c.authorName}, files:${c.files.length}`,
  );
}

console.log('— branches');
for (const b of await Git.branchList(fixture)) {
  console.log(`  ${b.isCurrent ? '*' : ' '} ${b.name} @ ${b.sha.slice(0, 7)}`);
}

console.log('— tags');
for (const t of await Git.tagList(fixture)) {
  console.log(`  ${t.name} @ ${t.sha.slice(0, 7)}`);
}

console.log('— diff (first parent of newest commit)');
const newest = commits[0];
if (newest?.parentIds[0]) {
  const diff = await Git.diff(fixture, newest.parentIds[0], newest.sha);
  console.log('  diff lines:', diff.split('\n').length);
}

// sanity assertions
if (commits.length < 5) throw new Error(`expected >= 5 commits, got ${commits.length}`);
if (!commits.some((c) => c.parentIds.length >= 2)) throw new Error('expected a merge commit');
if (!commits.some((c) => c.files.length > 0)) throw new Error('expected some commit to touch files');
const badDate = commits.find((c) => Number.isNaN(c.authorDate.getTime()));
if (badDate) throw new Error(`bad author date for ${badDate.sha}`);
console.log('\nOK — git engine verified against fixture');
