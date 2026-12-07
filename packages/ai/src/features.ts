/** @license Copyright (c) 2024 Commit Replay Authors */

// AI features for Commit Replay.
//
// Six features, all backed by the local FreeLLMAPI gateway and cached in the
// AIAnalysis table:
//
//   1. commit summaries            (keyed by commit SHA + prompt version)
//   2. changed-file explanations
//   3. pull request summaries
//   4. release storytelling
//   5. chapter narration           (replaces template output when available)
//   6. repository Q&A              (Postgres full-text search for context)
//
// Every function degrades gracefully: when the gateway is unavailable, rate
// limited, or opted out, a deterministic fallback is returned and the caller
// cannot tell the difference except through `generatedBy`.

import { createHash } from 'node:crypto';
import { prisma } from '@commit-replay/database';
import type { PlannedChapter } from '@commit-replay/analysis';
import { narrate } from '@commit-replay/analysis';
import type { GitCommit } from '@commit-replay/git';
import { complete, isGatewayConfigured } from './engine.js';

export const PROMPT_VERSION = 'v1';

type AnalysisType =
  | 'COMMIT_SUMMARY'
  | 'CHAPTER_NARRATION'
  | 'ARCHITECTURE_DIAGRAM'
  | 'PR_SUMMARY'
  | 'RELEASE_STORY'
  | 'FILE_EXPLANATION'
  | 'QA_ANSWER';

export interface CommitFacts {
  sha: string;
  message: string;
  authorName: string;
  insertions?: number;
  deletions?: number;
  files?: Array<{ path: string; additions?: number; deletions?: number }>;
}

export interface FileChangeFacts {
  path: string;
  oldPath?: string | null;
  status: string;
  additions: number;
  deletions: number;
  commit: { sha: string; message: string; authorName: string };
}

export interface AiFeatureResult {
  text: string;
  generatedBy: 'AI' | 'DETERMINISTIC';
}

function hash(...parts: string[]): string {
  return createHash('sha256').update(parts.join('\n')).digest('hex');
}

function subject(message: string): string {
  return message.split('\n')[0] ?? message;
}

/** Consent gate: repositories may explicitly opt out via an AIConsent row. */
async function isAiEnabled(repositoryId: string): Promise<boolean> {
  try {
    const optOut = await prisma.aIConsent.findFirst({
      where: { repositoryId, consent: false },
      select: { id: true },
    });
    return !optOut;
  } catch (err) {
    console.warn('[ai] consent lookup failed, falling back to deterministic:', err instanceof Error ? err.message : err);
    return false;
  }
}

async function readCache(
  repositoryId: string,
  analysisType: AnalysisType,
  promptHash: string,
): Promise<string | null> {
  try {
    const row = await prisma.aIAnalysis.findFirst({
      where: { repositoryId, analysisType, promptHash },
      orderBy: { createdAt: 'desc' },
      select: { output: true },
    });
    const out = row?.output as { content?: unknown } | null;
    return typeof out?.content === 'string' ? out.content : null;
  } catch (err) {
    console.warn('[ai] cache read failed:', err instanceof Error ? err.message : err);
    return null;
  }
}

async function writeCache(
  repositoryId: string,
  analysisType: AnalysisType,
  promptHash: string,
  _prompt: string,
  content: string,
  model: string,
  totalTokens: number | null,
): Promise<void> {
  try {
    await prisma.aIAnalysis.create({
      data: {
        repositoryId,
        analysisType,
        provider: 'freellmapi',
        model,
        promptHash,
        output: { content, promptVersion: PROMPT_VERSION },
        tokenUsage: totalTokens,
      },
    });
  } catch (err) {
    console.warn('[ai] cache write failed:', err instanceof Error ? err.message : err);
  }
}

/** Run an AI feature end-to-end: consent → cache → gateway → cache → fallback. */
async function runFeature(
  repositoryId: string,
  analysisType: AnalysisType,
  prompt: string,
  fallback: string,
  opts: { maxTokens?: number; temperature?: number } = {},
): Promise<AiFeatureResult> {
  const promptHash = hash(PROMPT_VERSION, analysisType, prompt);

  const cached = await readCache(repositoryId, analysisType, promptHash);
  if (cached !== null) {
    return { text: cached, generatedBy: 'AI' };
  }

  if (!isGatewayConfigured() || !(await isAiEnabled(repositoryId))) {
    return { text: fallback, generatedBy: 'DETERMINISTIC' };
  }

  const result = await complete(prompt, {
    rateKey: repositoryId,
    maxTokens: opts.maxTokens,
    temperature: opts.temperature,
  });

  if (result) {
    await writeCache(
      repositoryId,
      analysisType,
      promptHash,
      prompt,
      result.text,
      result.model,
      result.totalTokens,
    );
    return { text: result.text, generatedBy: 'AI' };
  }

  return { text: fallback, generatedBy: 'DETERMINISTIC' };
}

function commitList(commits: readonly CommitFacts[], limit: number): string {
  return commits
    .slice(0, limit)
    .map((c) => `- ${c.authorName}: ${subject(c.message)}`)
    .join('\n');
}

// ---------------------------------------------------------------------------
// 1. Commit summaries
// ---------------------------------------------------------------------------

export async function generateCommitSummary(
  repositoryId: string,
  repoName: string,
  commit: CommitFacts,
): Promise<AiFeatureResult> {
  const fallback = `${commit.authorName}: ${subject(commit.message)}${
    commit.insertions !== undefined || commit.deletions !== undefined
      ? ` (+${commit.insertions ?? 0}/−${commit.deletions ?? 0})`
      : ''
  }`;

  const files = (commit.files ?? []).slice(0, 10).map((f) => f.path);
  const prompt = `Summarize this Git commit in 1–2 sentences, focusing on what changed and why it matters.

Repository: ${repoName}
Author: ${commit.authorName}
Message: ${subject(commit.message)}
Files changed (${files.length}${(commit.files ?? []).length > 10 ? '+, showing first 10' : ''}):
${files.join('\n') || '(no file details)'}
Lines: +${commit.insertions ?? '?'}, -${commit.deletions ?? '?'}

A single short paragraph, professional tone. No preamble.`;

  return runFeature(repositoryId, 'COMMIT_SUMMARY', prompt, fallback, {
    maxTokens: 120,
  });
}

// ---------------------------------------------------------------------------
// 2. Changed-file explanations
// ---------------------------------------------------------------------------

export async function explainFileChange(
  repositoryId: string,
  repoName: string,
  file: FileChangeFacts,
): Promise<AiFeatureResult> {
  const sha7 = file.commit.sha.slice(0, 7);
  const fallback = `${file.path} was ${file.status.toLowerCase()} (+${file.additions}/−${file.deletions}) in ${sha7}.`;

  const prompt = `Explain the purpose of this file change in 1–2 sentences.

Repository: ${repoName}
File: ${file.path}${file.oldPath ? ` (renamed from ${file.oldPath})` : ''}
Change: ${file.status}
Lines: +${file.additions}, -${file.deletions}
Author: ${file.commit.authorName}
Commit message: ${subject(file.commit.message)}

What does this file likely do, and what does this change accomplish? Be specific but concise. No preamble.`;

  return runFeature(repositoryId, 'FILE_EXPLANATION', prompt, fallback, {
    maxTokens: 120,
  });
}

// ---------------------------------------------------------------------------
// 3. Pull request summaries
// ---------------------------------------------------------------------------

export async function generatePRSummary(
  repositoryId: string,
  repoName: string,
  pr: {
    number: number;
    title: string;
    body?: string | null;
    state: string;
    authorName: string;
    commits: readonly CommitFacts[];
  },
): Promise<AiFeatureResult> {
  const fallback = `PR #${pr.number} by ${pr.authorName}: ${pr.title} (${pr.state.toLowerCase()}, ${pr.commits.length} commit${pr.commits.length === 1 ? '' : 's'}).`;

  const prompt = `Write a 2–3 sentence summary of this pull request: what it does, how, and why it matters.

Repository: ${repoName}
PR #${pr.number}: ${pr.title}
State: ${pr.state}
Author: ${pr.authorName}
Commits (${pr.commits.length}):
${commitList(pr.commits, 10)}
${(pr.commits.length ?? 0) > 10 ? `(…and ${pr.commits.length - 10} more)` : ''}

Description:
${(pr.body ?? '').slice(0, 600) || '(none provided)'}`;

  return runFeature(repositoryId, 'PR_SUMMARY', prompt, fallback, {
    maxTokens: 200,
  });
}

// ---------------------------------------------------------------------------
// 4. Release storytelling
// ---------------------------------------------------------------------------

export async function generateReleaseStory(
  repositoryId: string,
  repoName: string,
  release: {
    name: string;
    tagName: string;
    releaseDate?: Date | null;
    prerelease?: boolean;
    commits: readonly CommitFacts[];
  },
): Promise<AiFeatureResult> {
  const authors = [...new Set(release.commits.map((c) => c.authorName))];
  const fallback = `${release.name} (${release.tagName}) ships ${release.commits.length} commit${release.commits.length === 1 ? '' : 's'} from ${authors.length} contributor${authors.length === 1 ? '' : 's'}: ${commitList(release.commits, 3).replaceAll('- ', '')}.`;

  const prompt = `Write a short, engaging story about this software release (2–3 short paragraphs): what's new, the problems it solves, and why users should care. Narrative tone, not release notes.

Repository: ${repoName}
Release: ${release.name} (tag ${release.tagName}${release.prerelease ? ', prerelease' : ''})
Date: ${release.releaseDate?.toISOString().slice(0, 10) ?? 'unknown'}
Contributors: ${authors.join(', ')}
Commits (${release.commits.length}):
${commitList(release.commits, 15)}
${(release.commits.length ?? 0) > 15 ? `(…and ${release.commits.length - 15} more)` : ''}`;

  return runFeature(repositoryId, 'RELEASE_STORY', prompt, fallback, {
    maxTokens: 400,
    temperature: 0.8,
  });
}

// ---------------------------------------------------------------------------
// 5. Chapter narration (pipeline integration)
// ---------------------------------------------------------------------------

export async function generateChapterNarration(
  repositoryId: string,
  repoName: string,
  chapter: PlannedChapter,
  commits: readonly GitCommit[],
): Promise<AiFeatureResult> {
  const deterministic = narrate(chapter, commits, { repositoryName: repoName });
  const bySha = new Map(commits.map((c) => [c.sha, c]));
  const chapterCommits = chapter.commitShas
    .map((sha) => bySha.get(sha))
    .filter((c): c is GitCommit => c !== undefined)
    .map((c) => ({
      sha: c.sha,
      message: c.message,
      authorName: c.authorName,
      insertions: c.files?.reduce((s, f) => s + f.additions, 0),
      deletions: c.files?.reduce((s, f) => s + f.deletions, 0),
    }));

  if (chapterCommits.length === 0) {
    return { text: deterministic, generatedBy: 'DETERMINISTIC' };
  }

  const prompt = `You are a software historian writing the narration for one chapter of a repository's story.

Repository: ${repoName}
Chapter: "${chapter.title}"
Chapter description: ${chapter.description ?? 'N/A'}
Commits in this chapter (${chapterCommits.length}):
${commitList(chapterCommits, 12)}
${chapterCommits.length > 12 ? `(…and ${chapterCommits.length - 12} more)` : ''}

Write 2–4 sentences of engaging narration: what happened in this chapter and why it matters in the story of the repository. Match the tone of a documentary voiceover. No preamble.`;

  return runFeature(repositoryId, 'CHAPTER_NARRATION', prompt, deterministic, {
    maxTokens: 250,
  });
}

// ---------------------------------------------------------------------------
// 6. Repository Q&A (Postgres full-text search for context)
// ---------------------------------------------------------------------------

/**
 * Build a prefix-matching tsquery string from free text: each word becomes
 * `word:*`, joined with OR for recall (ts_rank then favors documents matching
 * more terms). Stop words and punctuation are stripped so to_tsquery can't
 * choke. Returns null when nothing usable remains.
 */
const STOP_WORDS = new Set([
  'how', 'does', 'did', 'do', 'is', 'are', 'was', 'were', 'what', 'when',
  'where', 'why', 'who', 'this', 'that', 'the', 'a', 'an', 'with', 'for',
  'and', 'of', 'in', 'on', 'to', 'it', 'its', 'as', 'at', 'by', 'from',
  'my', 'your', 'our', 'we', 'you', 'they', 'be', 'been', 'have', 'has',
  'had', 'will', 'would', 'can', 'could', 'should', 'not', 'about', 'into',
]);

function toPrefixTsquery(text: string): string | null {
  const parts = text
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.replace(/[^a-z0-9_]/g, ''))
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
  return parts.length ? [...new Set(parts)].map((w) => `${w}:*`).join(' | ') : null;
}

interface FtsCommitRow {
  sha: string;
  message: string;
  authorName: string;
  authorDate: Date;
}

interface FtsFileRow {
  path: string;
  touchCount: bigint;
}

async function searchCommitsFts(
  repositoryId: string,
  question: string,
  limit: number,
): Promise<FtsCommitRow[]> {
  const tsquery = toPrefixTsquery(question);
  if (!tsquery) return [];
  return prisma.$queryRaw<FtsCommitRow[]>`
    SELECT "sha", "message", "authorName", "authorDate"
    FROM "Commit"
    WHERE "repositoryId" = ${repositoryId}
      AND to_tsvector('english', "message" || ' ' || "authorName")
          @@ to_tsquery('english', ${tsquery})
    ORDER BY ts_rank(
               to_tsvector('english', "message" || ' ' || "authorName"),
               to_tsquery('english', ${tsquery})
             ) DESC,
             "authorDate" DESC
    LIMIT ${limit}`;
}

async function searchFilesFts(
  repositoryId: string,
  question: string,
  limit: number,
): Promise<FtsFileRow[]> {
  const tsquery = toPrefixTsquery(question);
  if (!tsquery) return [];
  return prisma.$queryRaw<FtsFileRow[]>`
    SELECT f."path", COUNT(*) AS "touchCount"
    FROM "ChangedFile" f
    WHERE f."repositoryId" = ${repositoryId}
      AND to_tsvector('simple', replace(f."path", '/', ' '))
          @@ to_tsquery('simple', ${tsquery})
    GROUP BY f."path"
    ORDER BY "touchCount" DESC
    LIMIT ${limit}`;
}

/** Retrieve repository context for a question via full-text search. */
export async function retrieveContext(
  repositoryId: string,
  question: string,
): Promise<{ commits: FtsCommitRow[]; files: FtsFileRow[] }> {
  const [commits, files] = await Promise.all([
    searchCommitsFts(repositoryId, question, 20).catch(() => []),
    searchFilesFts(repositoryId, question, 20).catch(() => []),
  ]);
  return { commits, files };
}

export async function answerRepositoryQuestion(
  repositoryId: string,
  repoName: string,
  question: string,
): Promise<AiFeatureResult> {
  const { commits, files } = await retrieveContext(repositoryId, question);

  const deterministic =
    commits.length === 0
      ? `No commits in ${repoName} match "${question}". Try different keywords — for example a feature name, file path, or contributor.`
      : `Based on commit history in ${repoName}, these commits match "${question}":\n${commits
          .slice(0, 5)
          .map((c) => `- ${c.sha.slice(0, 7)} ${c.authorName}: ${subject(c.message)}`)
          .join('\n')}`;

  const prompt = `Answer this question about the repository "${repoName}" using only the context below. If the context is insufficient, say so and suggest what to search for.

Question: ${question}

Matching commits (${commits.length}):
${commits
  .map((c) => `- ${c.sha.slice(0, 7)} (${c.authorDate.toISOString().slice(0, 10)}) ${c.authorName}: ${subject(c.message)}`)
  .join('\n') || '(none)'}

Files touched matching the question (${files.length}):
${files.map((f) => `- ${f.path} (${f.touchCount} commits)`).join('\n') || '(none)'}`;

  // Q&A is interactive: cache answers, but questions may evolve — the prompt
  // hash includes the retrieved context, so a changed corpus invalidates it.
  const promptHash = hash(PROMPT_VERSION, 'QA_ANSWER', prompt);
  const cached = await readCache(repositoryId, 'QA_ANSWER', promptHash);
  if (cached !== null) {
    return { text: cached, generatedBy: 'AI' };
  }

  if (!isGatewayConfigured() || !(await isAiEnabled(repositoryId))) {
    return { text: deterministic, generatedBy: 'DETERMINISTIC' };
  }

  const result = await complete(prompt, {
    rateKey: repositoryId,
    maxTokens: 350,
    temperature: 0.4,
  });

  if (result) {
    await writeCache(
      repositoryId,
      'QA_ANSWER',
      promptHash,
      prompt,
      result.text,
      result.model,
      result.totalTokens,
    );
    return { text: result.text, generatedBy: 'AI' };
  }

  return { text: deterministic, generatedBy: 'DETERMINISTIC' };
}
