import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@commit-replay/database';
import { narrate } from '@commit-replay/analysis';
import type { PlannedChapter } from '@commit-replay/analysis';
import type { GitCommit } from '@commit-replay/git';
import { getCurrentUser, requireRepoAccess } from '@/lib/session';
import { getOrCreateReplay } from '@/lib/replay';

export const dynamic = 'force-dynamic';

interface RegenerateNarrationRequest {
  chapterId: string;
  provider?: 'openai' | 'anthropic' | 'openrouter' | 'ollama' | 'custom';
  model?: string;
  customEndpoint?: string;
  customApiKey?: string;
  temperature?: number;
  maxTokens?: number;
  prompt?: string;
}

// Provider configurations (allowlisted endpoints)
const PROVIDER_CONFIGS: Record<string, { endpoint: string; defaultModel: string; headers: (key: string) => Record<string, string> }> = {
  openai: {
    endpoint: 'https://api.openai.com/v1/chat/completions',
    defaultModel: 'gpt-4o-mini',
    headers: (key: string) => ({
      'content-type': 'application/json',
      authorization: `Bearer ${key}`,
    }),
  },
  anthropic: {
    endpoint: 'https://api.anthropic.com/v1/messages',
    defaultModel: 'claude-3-haiku-20240307',
    headers: (key: string) => ({
      'content-type': 'application/json',
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
    }),
  },
  openrouter: {
    endpoint: 'https://openrouter.ai/api/v1/chat/completions',
    defaultModel: 'anthropic/claude-3-haiku',
    headers: (key: string) => ({
      'content-type': 'application/json',
      authorization: `Bearer ${key}`,
      'HTTP-Referer': 'https://commit-replay.app',
      'X-Title': 'Commit Replay',
    }),
  },
  ollama: {
    // Note: localhost allowed only for ollama; validated separately
    endpoint: 'http://localhost:11434/api/chat',
    defaultModel: 'llama3.2',
    headers: () => ({
      'content-type': 'application/json',
    }),
  },
};

/** Validate URL against SSRF: must be HTTPS (except ollama localhost), not private IP, not localhost (except ollama). */
function validateEndpoint(url: string, provider: string): { valid: boolean; error?: string } {
  try {
    const u = new URL(url);
    
    // Only allow HTTP/HTTPS
    if (!['http:', 'https:'].includes(u.protocol)) {
      return { valid: false, error: 'Only HTTP/HTTPS endpoints allowed' };
    }

    // Ollama is special-cased to allow localhost
    if (provider === 'ollama') {
      if (u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '::1') {
        return { valid: true };
      }
      // If not localhost, must be HTTPS
      if (u.protocol !== 'https:') {
        return { valid: false, error: 'Remote Ollama endpoints must use HTTPS' };
      }
    }

    // All other providers: must be HTTPS
    if (u.protocol !== 'https:') {
      return { valid: false, error: 'Only HTTPS endpoints allowed' };
    }

    // Block private/internal IP ranges (RFC 1918, loopback, link-local, multicast, reserved)
    const hostname = u.hostname;
    if (
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname === '::1' ||
      hostname.endsWith('.local') ||
      /^10\./.test(hostname) ||
      /^192\.168\./.test(hostname) ||
      /^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(hostname) || // 172.16-31
      /^169\.254\./.test(hostname) || // link-local
      /^127\./.test(hostname) || // loopback
      /^0\./.test(hostname) || // reserved
      /^22[4-9]\./.test(hostname) || /^23[0-9]\./.test(hostname) // multicast
    ) {
      return { valid: false, error: 'Private/internal IP addresses and localhost are not allowed' };
    }

    // For custom provider, allow any HTTPS domain (but not IPs directly for safety? allow domains)
    if (provider === 'custom') {
      // Require a hostname, not bare IP (forces DNS resolution)
      if (/^\d+\.\d+\.\d+\.\d+$/.test(hostname)) {
        return { valid: false, error: 'Custom endpoint must use a hostname, not an IP address' };
      }
    }

    return { valid: true };
  } catch {
    return { valid: false, error: 'Invalid URL format' };
  }
}

function buildPrompt(chapter: any, commits: any[], repoName: string, customPrompt?: string): string {
  if (customPrompt) {
    return customPrompt
      .replace('{chapterTitle}', chapter.title)
      .replace('{chapterDescription}', chapter.description || 'N/A')
      .replace('{repoName}', repoName)
      .replace('{commits}', commits.map(c => `- ${c.authorName}: ${c.message.split('\n')[0]}`).join('\n'));
  }

  return `You are a software historian writing a clear, engaging narrative for a Git repository chapter titled "${chapter.title}".

Repository: ${repoName}
Description: ${chapter.description ?? 'N/A'}
Commits included:
${commits.map(c => `- ${c.authorName}: ${c.message.split('\n')[0]}`).join('\n')}

Write a concise 2-3 sentence summary explaining what was built/changed in this chapter and why it matters. Keep it engaging and professional.`;
}

async function callAIProvider(
  provider: string,
  apiKey: string,
  endpoint: string,
  model: string,
  prompt: string,
  temperature: number,
  maxTokens: number
): Promise<string> {
  const config = PROVIDER_CONFIGS[provider];
  
  if (!config && provider !== 'custom') {
    throw new Error(`Unknown provider: ${provider}`);
  }

  const finalEndpoint = provider === 'custom' ? endpoint : config?.endpoint;
  const finalModel = model || config?.defaultModel || 'gpt-4o-mini';
  const finalHeaders = config ? config.headers(apiKey) : { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` };

  // Anthropic has a different API format
  if (provider === 'anthropic') {
    const res = await fetch(finalEndpoint, {
      method: 'POST',
      headers: finalHeaders,
      body: JSON.stringify({
        model: finalModel,
        max_tokens: maxTokens,
        temperature,
        messages: [{ role: 'user', content: prompt }],
      }),
    });

    if (!res.ok) {
      const err = await res.text();
      throw new Error(`Anthropic API error (${res.status}): ${err}`);
    }

    const data = await res.json() as { content?: Array<{ text?: string }> };
    return data.content?.[0]?.text?.trim() || '';
  }

  // Ollama has a different API format
  if (provider === 'ollama') {
    const res = await fetch(finalEndpoint, {
      method: 'POST',
      headers: finalHeaders,
      body: JSON.stringify({
        model: finalModel,
        messages: [{ role: 'user', content: prompt }],
        stream: false,
        options: { temperature, num_predict: maxTokens },
      }),
    });

    if (!res.ok) {
      const err = await res.text();
      throw new Error(`Ollama API error (${res.status}): ${err}`);
    }

    const data = await res.json() as { message?: { content?: string } };
    return data.message?.content?.trim() || '';
  }

  // OpenAI-compatible format (OpenAI, OpenRouter, Custom)
  const res = await fetch(finalEndpoint, {
    method: 'POST',
    headers: finalHeaders,
    body: JSON.stringify({
      model: finalModel,
      messages: [{ role: 'user', content: prompt }],
      max_tokens: maxTokens,
      temperature,
    }),
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`${provider} API error (${res.status}): ${err}`);
  }

  const data = await res.json() as { choices?: Array<{ message?: { content?: string } }> };
  return data.choices?.[0]?.message?.content?.trim() || '';
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id: repoId } = await context.params;

  // Get authenticated user
  const user = await getCurrentUser(req.headers);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Verify user has access to this repository
  try {
    await requireRepoAccess(repoId, user);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Forbidden';
    const status = msg.includes('not found') ? 404 : 403;
    return NextResponse.json({ error: msg }, { status });
  }

  const body = await req.json() as RegenerateNarrationRequest;
  const { 
    chapterId, 
    provider = 'openai', 
    model, 
    customEndpoint, 
    customApiKey, 
    temperature = 0.7, 
    maxTokens = 250,
    prompt 
  } = body;

  if (!chapterId) {
    return NextResponse.json({ error: 'chapterId is required' }, { status: 400 });
  }

  // Validate provider
  if (!PROVIDER_CONFIGS[provider] && provider !== 'custom') {
    return NextResponse.json({ error: 'Invalid provider' }, { status: 400 });
  }

  // For custom provider, require endpoint and API key + validate SSRF
  if (provider === 'custom' && (!customEndpoint || !customApiKey)) {
    return NextResponse.json({ error: 'Custom provider requires endpoint and API key' }, { status: 400 });
  }

  // SSRF validation for custom endpoint
  const endpointToValidate = customEndpoint || PROVIDER_CONFIGS[provider]?.endpoint;
  if (endpointToValidate) {
    const validation = validateEndpoint(endpointToValidate, provider);
    if (!validation.valid) {
      return NextResponse.json({ error: `Invalid endpoint: ${validation.error}` }, { status: 400 });
    }
  }

  // Get chapter and verify it belongs to this repository
  const chapter = await prisma.changeChapter.findUnique({
    where: { id: chapterId },
    include: { 
      repository: { select: { id: true, owner: true, name: true } },
      commits: { 
        orderBy: { authorDate: 'desc' },
        include: { changedFiles: true },
      },
    },
  });

  if (!chapter || chapter.repository.id !== repoId) {
    return NextResponse.json({ error: 'Chapter not found' }, { status: 404 });
  }

  // Get the AI provider API key from environment or request
  let apiKey = customApiKey;
  if (!apiKey) {
    // Check environment variables for the selected provider
    const envKeyMap: Record<string, string> = {
      openai: 'OPENAI_API_KEY',
      anthropic: 'ANTHROPIC_API_KEY',
      openrouter: 'OPENROUTER_API_KEY',
      ollama: '', // Ollama typically doesn't need an API key
      custom: 'AI_API_KEY',
    };
    apiKey = process.env[envKeyMap[provider] || 'AI_API_KEY'] || '';
  }

  // For Ollama, API key is optional
  if (!apiKey && provider !== 'ollama') {
    return NextResponse.json({ 
      error: `No API key configured for ${provider}. Set ${provider.toUpperCase()}_API_KEY or provide customApiKey.` 
    }, { status: 400 });
  }

  // Generate deterministic fallback narration
  const plannedChapter: PlannedChapter = {
    order: 0, // Not used by narrate
    title: chapter.title,
    description: chapter.description ?? '',
    startSha: chapter.commits[0]?.sha || '',
    endSha: chapter.commits[chapter.commits.length - 1]?.sha || '',
    commitShas: chapter.commits.map(c => c.sha),
    commitCount: chapter.commitCount,
    stats: {
      additions: chapter.commits.reduce((s, c) => s + c.insertions, 0),
      deletions: chapter.commits.reduce((s, c) => s + c.deletions, 0),
      filesTouched: 0, // Not tracked in this context
      authors: [...new Set(chapter.commits.map(c => c.authorName))],
      startedAt: chapter.commits[chapter.commits.length - 1]?.authorDate.toISOString() || new Date().toISOString(),
      endedAt: chapter.commits[0]?.authorDate.toISOString() || new Date().toISOString(),
    },
  };

  const gitCommits: GitCommit[] = chapter.commits.map(c => ({
    sha: c.sha,
    shortSha: c.sha.slice(0, 7),
    message: c.message,
    authorName: c.authorName,
    authorEmail: c.authorEmail,
    authorDate: c.authorDate,
    committerName: c.committerName || c.authorName,
    committerEmail: c.committerEmail || c.authorEmail,
    committerDate: c.committerDate || c.authorDate,
    parentIds: [], // Not available in this context
    files: (c.changedFiles || []).map(f => ({
      path: f.path,
      oldPath: f.oldPath || undefined,
      status: f.status === 'ADDED' ? 'A' : f.status === 'MODIFIED' ? 'M' : f.status === 'DELETED' ? 'D' : f.status === 'RENAMED' ? 'R' : f.status === 'COPIED' ? 'C' : 'T',
      additions: f.additions,
      deletions: f.deletions,
      changes: f.additions + f.deletions,
      type: f.fileType === 'CODE' ? 'CODE' : f.fileType === 'DOCUMENTATION' ? 'DOC' : f.fileType === 'CONFIG' ? 'CONFIG' : f.fileType === 'TEST' ? 'TEST' : f.fileType === 'BINARY' ? 'BINARY' : 'OTHER',
    })),
  }));

  const deterministicText = narrate(plannedChapter, gitCommits, { repositoryName: `${chapter.repository.owner}/${chapter.repository.name}` });

  // Try to generate AI narration
  let aiText: string | null = null;
  let generatedBy: 'AI' | 'DETERMINISTIC' = 'DETERMINISTIC';
  let error: string | null = null;

  if (apiKey || provider === 'ollama') {
    try {
      const finalPrompt = buildPrompt(chapter, chapter.commits, `${chapter.repository.owner}/${chapter.repository.name}`, prompt);
      const endpoint = customEndpoint || PROVIDER_CONFIGS[provider]?.endpoint || '';
      
      aiText = await callAIProvider(
        provider,
        apiKey || 'ollama', // Ollama doesn't need real key
        endpoint,
        model || PROVIDER_CONFIGS[provider]?.defaultModel || 'gpt-4o-mini',
        finalPrompt,
        temperature,
        maxTokens
      );

      if (aiText) {
        generatedBy = 'AI';
      }
    } catch (err) {
      error = err instanceof Error ? err.message : 'Unknown error';
      console.warn('[narration:regenerate] AI generation failed:', error);
    }
  }

  const finalContent = aiText || deterministicText;

  // Update or create narration
  const narration = await prisma.chapterNarration.upsert({
    where: { chapterId },
    create: {
      chapterId,
      content: finalContent,
      generatedBy,
    },
    update: {
      content: finalContent,
      generatedBy,
    },
  });

  // Resolve the replay for version history
  const replay = await getOrCreateReplay(repoId, user.id);
  if (!replay) {
    return NextResponse.json({ error: 'Repository not found' }, { status: 404 });
  }

  // Create a new version of the replay with the edit
  await prisma.replayVersion.create({
    data: {
      replayId: replay.id,
      version: replay.version + 1,
      name: `Re-generate: ${chapter.title} (${generatedBy})`,
      chapterIds: [chapterId],
      narrationEdits: { [chapterId]: finalContent },
    },
  });

  await prisma.replay.update({
    where: { id: replay.id },
    data: { version: { increment: 1 } },
  });

  return NextResponse.json({ 
    narration,
    generatedBy,
    usedFallback: !aiText,
    error,
  });
}