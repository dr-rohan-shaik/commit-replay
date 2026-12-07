/** @license Copyright (c) 2024 Commit Replay Authors */

// FreeLLMAPI gateway client.
//
// Talks to the local OpenAI-compatible gateway (http://127.0.0.1:31415/v1)
// that ships with the developer's OpenCode installation. The bearer key is
// read at runtime from opencode's auth file — never hardcoded, never sent to
// the browser. All failures degrade gracefully: callers receive `null` and
// fall back to deterministic output.

import { homedir } from 'node:os';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';

function positiveIntEnv(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

const GATEWAY_URL =
  process.env.FREELLMAPI_URL ?? 'http://127.0.0.1:31415/v1/chat/completions';
const DEFAULT_MODEL = process.env.FREELLMAPI_MODEL ?? 'kilo-auto';
const TIMEOUT_MS = positiveIntEnv(process.env.AI_TIMEOUT_MS, 60_000);
const MAX_RETRIES = 3;
const RETRY_BASE_DELAY_MS = 1_000;

// Usage limit: a simple in-process token bucket per repository. The gateway
// is free, but a runaway pipeline must not hammer it (or the upstream
// provider pool) with unbounded parallel requests.
const RATE_LIMIT_CALLS = positiveIntEnv(process.env.AI_RATE_LIMIT, 30);
const RATE_LIMIT_WINDOW_MS = 60_000;

const rateBuckets = new Map<string, number[]>();

/** Rate limiter: true when a call is allowed under the per-repo budget. */
export function allowRateLimitedCall(key: string): boolean {
  const now = Date.now();
  const hits = (rateBuckets.get(key) ?? []).filter(
    (t) => now - t < RATE_LIMIT_WINDOW_MS,
  );
  if (hits.length >= RATE_LIMIT_CALLS) {
    rateBuckets.set(key, hits);
    return false;
  }
  hits.push(now);
  rateBuckets.set(key, hits);
  return true;
}

/**
 * Resolve the gateway bearer key.
 *
 * Order: explicit env override → opencode's auth.json (freellmapi entry).
 * The auth file lives at ~/.local/share/opencode/auth.json on all platforms.
 */
export function resolveGatewayKey(): string | undefined {
  if (process.env.FREELLMAPI_API_KEY) return process.env.FREELLMAPI_API_KEY;
  if (process.env.AI_API_KEY) return process.env.AI_API_KEY;

  const candidates = [
    join(homedir(), '.local', 'share', 'opencode', 'auth.json'),
    // Older opencode versions on Windows stored config here.
    join(homedir(), 'AppData', 'Roaming', 'opencode', 'auth.json'),
  ];

  for (const path of candidates) {
    try {
      const auth = JSON.parse(readFileSync(path, 'utf-8')) as {
        freellmapi?: { key?: string };
      };
      if (auth.freellmapi?.key) return auth.freellmapi.key;
    } catch {
      // Missing or unreadable file — try the next candidate.
    }
  }
  return undefined;
}

/** True when the gateway is configured and reachable-config-wise. */
export function isGatewayConfigured(): boolean {
  return resolveGatewayKey() !== undefined;
}

export interface CompletionOptions {
  model?: string;
  maxTokens?: number;
  temperature?: number;
  /** Extra guard for on-demand routes: skip rate limit when false. */
  rateKey?: string;
}

export interface CompletionResult {
  text: string;
  model: string;
  totalTokens: number | null;
}

/**
 * One completion with retry + exponential backoff and a hard timeout.
 * Returns null on exhaustion — callers must degrade gracefully.
 */
export async function complete(
  prompt: string,
  opts: CompletionOptions = {},
): Promise<CompletionResult | null> {
  if (opts.rateKey && !allowRateLimitedCall(opts.rateKey)) {
    console.warn('[ai] rate limit reached for', opts.rateKey);
    return null;
  }

  const apiKey = resolveGatewayKey();
  if (!apiKey) {
    console.warn('[ai] no FreeLLMAPI key found (checked env + opencode auth.json)');
    return null;
  }

  const gatewayUrl = process.env.FREELLMAPI_URL ?? GATEWAY_URL;
  const model = opts.model ?? process.env.FREELLMAPI_MODEL ?? DEFAULT_MODEL;
  const timeoutMs = positiveIntEnv(process.env.AI_TIMEOUT_MS, TIMEOUT_MS);

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(gatewayUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: [
            {
              role: 'system',
              content:
                'You write finished content for Commit Replay, a Git repository storytelling product. Output ONLY the requested text — never describe what the user asked for, never mention "the user", never explain your reasoning, never add meta-commentary. Answer only from the supplied repository context. Plain text, no markdown headings.',
            },
            { role: 'user', content: prompt },
          ],
          max_tokens: opts.maxTokens ?? 250,
          temperature: opts.temperature ?? 0.7,
        }),
        signal: controller.signal,
      });

      if (res.ok) {
        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
          usage?: { total_tokens?: number };
          model?: string;
        };
        const text = data.choices?.[0]?.message?.content?.trim();
        if (text) {
          return {
            text,
            model: data.model ?? model,
            totalTokens: data.usage?.total_tokens ?? null,
          };
        }
        // Empty completion is a retryable anomaly.
      } else if (res.status >= 400 && res.status < 500) {
        // Client errors (auth, bad model, bad request) will not heal on retry.
        const body = await res.text().catch(() => '');
        console.warn(`[ai] gateway client error ${res.status}: ${body.slice(0, 200)}`);
        return null;
      } else {
        console.warn(`[ai] gateway server error ${res.status}, attempt ${attempt + 1}`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`[ai] attempt ${attempt + 1} failed: ${msg}`);
    } finally {
      clearTimeout(timer);
    }

    if (attempt < MAX_RETRIES - 1) {
      const delay = RETRY_BASE_DELAY_MS * 2 ** attempt;
      await new Promise((r) => setTimeout(r, delay));
    }
  }

  return null;
}
