// AI Narration engine for Commit Replay.
// Uses OpenAI (or compatible endpoints) when OPENAI_API_KEY is supplied,
// with graceful deterministic fallback to template-based narration.

import type { GitCommit } from '@commit-replay/git';
import type { PlannedChapter } from '@commit-replay/analysis';
import { narrate } from '@commit-replay/analysis';

export async function generateNarration(
  chapter: PlannedChapter,
  commits: readonly GitCommit[],
  repoName: string,
): Promise<{ content: string; generatedBy: 'AI' | 'DETERMINISTIC' }> {
  const apiKey = process.env.AI_API_KEY || process.env.OPENAI_API_KEY;
  const apiEndpoint = process.env.AI_API_ENDPOINT || 'https://api.openai.com/v1/chat/completions';
  const modelName = process.env.AI_MODEL || 'gpt-4o-mini';

  const deterministicText = narrate(chapter, commits, { repositoryName: repoName });

  if (!apiKey) {
    return { content: deterministicText, generatedBy: 'DETERMINISTIC' };
  }

  const bySha = new Map(commits.map((c) => [c.sha, c]));
  const chapterCommits = chapter.commitShas
    .map((sha) => bySha.get(sha))
    .filter((c): c is GitCommit => c !== undefined);

  const commitSummaries = chapterCommits
    .slice(0, 10)
    .map((c) => `- ${c.authorName}: ${c.message.split('\n')[0]}`)
    .join('\n');

  const prompt = `You are a software historian writing a clear, engaging narrative for a Git repository chapter titled "${chapter.title}".
  
Repository: ${repoName}
Description: ${chapter.description ?? 'N/A'}
Commits included:
${commitSummaries}

Write a concise 2-3 sentence summary explaining what was built/changed in this chapter and why it matters. Keep it engaging and professional.`;

  try {
    const res = await fetch(apiEndpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: modelName,
        messages: [{ role: 'user', content: prompt }],
        max_tokens: 250,
        temperature: 0.7,
      }),
    });

    if (!res.ok) {
      console.warn(`[ai] AI API request failed (${res.status}), falling back to deterministic narration`);
      return { content: deterministicText, generatedBy: 'DETERMINISTIC' };
    }

    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const aiText = data.choices?.[0]?.message?.content?.trim();

    if (aiText) {
      return { content: aiText, generatedBy: 'AI' };
    }
  } catch (err) {
    console.warn('[ai] Failed to generate AI narration:', err instanceof Error ? err.message : err);
  }

  return { content: deterministicText, generatedBy: 'DETERMINISTIC' };
}
