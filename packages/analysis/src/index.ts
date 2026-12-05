/** @license Copyright (c) 2024 Commit Replay Authors */

// Analysis package: deterministic chapter generation from git history.
export { parseConventionalSubject, pathTopic, humanize, dominantTopic, dominantType } from './topics';
export type { CommitType } from './topics';
export { chapterize, buildTitle as buildChapterTitle } from './chapterize';
export type { ChapterOptions, PlannedChapter } from './chapterize';
export { narrate } from './narrate';
export type { NarrationOptions } from './narrate';
