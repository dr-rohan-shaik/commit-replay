/** @license Copyright (c) 2024 Commit Replay Authors */

// @commit-replay/ai — AI features powered by the local FreeLLMAPI gateway.
//
// Public API:
//   engine   — gateway client (complete, resolveGatewayKey, rate limiting)
//   features — the six AI features with AIAnalysis-backed caching

export {
  complete,
  resolveGatewayKey,
  isGatewayConfigured,
  allowRateLimitedCall,
  type CompletionOptions,
  type CompletionResult,
} from './engine.js';

export {
  PROMPT_VERSION,
  generateCommitSummary,
  explainFileChange,
  generatePRSummary,
  generateReleaseStory,
  generateChapterNarration,
  answerRepositoryQuestion,
  retrieveContext,
  type CommitFacts,
  type FileChangeFacts,
  type AiFeatureResult,
} from './features.js';
