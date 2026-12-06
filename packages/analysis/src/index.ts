/** @license Copyright (c) 2024 Commit Replay Authors */

// Analysis package: deterministic chapter generation from git history.
export { parseConventionalSubject, pathTopic, humanize, dominantTopic, dominantType } from './topics.js';
export type { CommitType } from './topics.js';
export { chapterize, buildTitle as buildChapterTitle } from './chapterize.js';
export type { ChapterOptions, PlannedChapter } from './chapterize.js';
export { narrate } from './narrate.js';
export type { NarrationOptions } from './narrate.js';
