/** @license Copyright (c) 2024 Commit Replay Authors */

// Analysis package: deterministic chapter generation from git history.
export { parseConventionalSubject, pathTopic, humanize, dominantTopic, dominantType } from './topics.ts';
export type { CommitType } from './topics.ts';
export { chapterize, buildTitle as buildChapterTitle } from './chapterize.ts';
export type { ChapterOptions, PlannedChapter } from './chapterize.ts';
export { narrate } from './narrate.ts';
export type { NarrationOptions } from './narrate.ts';
