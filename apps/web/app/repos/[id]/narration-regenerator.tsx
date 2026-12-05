'use client';

import { useState, useCallback } from 'react';
import { cn } from '@/lib/utils';

interface NarrationRegeneratorProps {
  chapterId: string;
  repoId: string;
  chapterTitle: string;
  currentContent: string;
  currentGeneratedBy: string;
  onRegenerated: (newContent: string, generatedBy: string) => void;
  className?: string;
}

const PROVIDERS = [
  { id: 'openai', name: 'OpenAI', models: ['gpt-4o', 'gpt-4o-mini', 'gpt-4-turbo', 'gpt-3.5-turbo'], envKey: 'OPENAI_API_KEY' },
  { id: 'anthropic', name: 'Anthropic', models: ['claude-3-5-sonnet-20241022', 'claude-3-haiku-20240307', 'claude-3-opus-20240229'], envKey: 'ANTHROPIC_API_KEY' },
  { id: 'openrouter', name: 'OpenRouter', models: ['anthropic/claude-3.5-sonnet', 'anthropic/claude-3-haiku', 'openai/gpt-4o', 'meta-llama/llama-3.1-70b'], envKey: 'OPENROUTER_API_KEY' },
  { id: 'ollama', name: 'Ollama (Local)', models: ['llama3.2', 'llama3.1', 'codellama', 'mistral', 'qwen2.5-coder'], envKey: null },
  { id: 'custom', name: 'Custom OpenAI-Compatible', models: [], envKey: 'AI_API_KEY' },
] as const;

export function NarrationRegenerator({ 
  chapterId, 
  repoId, 
  chapterTitle, 
  currentContent, 
  currentGeneratedBy,
  onRegenerated,
  className 
}: NarrationRegeneratorProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [provider, setProvider] = useState('openai');
  const [model, setModel] = useState('gpt-4o-mini');
  const [customEndpoint, setCustomEndpoint] = useState('');
  const [customApiKey, setCustomApiKey] = useState('');
  const [temperature, setTemperature] = useState(0.7);
  const [maxTokens, setMaxTokens] = useState(250);
  const [customPrompt, setCustomPrompt] = useState('');
  const [result, setResult] = useState<{ content: string; generatedBy: string; error?: string } | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const selectedProviderConfig = PROVIDERS.find(p => p.id === provider);
  const isCustomProvider = provider === 'custom';
  const isOllama = provider === 'ollama';

  const handleRegenerate = async () => {
    setIsLoading(true);
    setResult(null);

    try {
      const res = await fetch(`/api/repos/${repoId}/narration/regenerate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chapterId,
          provider,
          model: isCustomProvider ? model : (model || selectedProviderConfig?.models[0]),
          customEndpoint: isCustomProvider ? customEndpoint : undefined,
          customApiKey: customApiKey || undefined,
          temperature,
          maxTokens,
          prompt: customPrompt || undefined,
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || 'Failed to regenerate narration');
      }

      setResult({
        content: data.narration.content,
        generatedBy: data.generatedBy,
        error: data.error,
      });

      // Call the callback to update parent
      onRegenerated(data.narration.content, data.generatedBy);
    } catch (err) {
      setResult({
        content: currentContent,
        generatedBy: 'ERROR',
        error: err instanceof Error ? err.message : 'Unknown error',
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleApply = () => {
    if (result) {
      onRegenerated(result.content, result.generatedBy);
      setIsOpen(false);
      setResult(null);
    }
  };

  const handleCancel = () => {
    setIsOpen(false);
    setResult(null);
  };

  // Reset model when provider changes
  const handleProviderChange = (newProvider: string) => {
    setProvider(newProvider as typeof provider);
    const config = PROVIDERS.find(p => p.id === newProvider);
    const firstModel = config?.models[0];
    if (firstModel) {
      setModel(firstModel);
    } else {
      setModel('');
    }
    setCustomEndpoint('');
    setCustomApiKey('');
  };

  return (
    <div className={cn('border border-zinc-800/60 rounded-lg bg-zinc-900/40', className)}>
      {/* Trigger button */}
      <button
        onClick={() => setIsOpen(true)}
        disabled={isLoading}
        className="w-full flex items-center gap-2 p-3 rounded-lg border border-zinc-800 bg-zinc-800/30 text-zinc-400 hover:text-sky-400 hover:border-zinc-700 transition disabled:opacity-50"
      >
        <span className="text-lg">🔄</span>
        <span className="text-sm font-medium">Re-generate with AI</span>
        <span className="ml-auto text-xs text-zinc-500">
          Current: {currentGeneratedBy === 'AI' ? '✨ AI' : currentGeneratedBy === 'USER_EDIT' ? '✎ Custom' : '📝 Template'}
        </span>
      </button>

      {/* Modal */}
      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 animate-fade-in"
             onClick={handleCancel}
             role="dialog"
             aria-modal="true"
             aria-labelledby="regenerator-title">
        <div className="w-full max-w-2xl max-h-[90vh] overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950 animate-slide-up"
             onClick={e => e.stopPropagation()}>
          
          {/* Header */}
          <div className="flex items-center justify-between p-4 border-b border-zinc-800">
            <h2 id="regenerator-title" className="text-lg font-semibold text-zinc-100">
              Re-generate Narration: {chapterTitle}
            </h2>
            <button
              onClick={handleCancel}
              className="p-1 rounded text-zinc-500 hover:text-zinc-300 hover:bg-zinc-800 transition"
              aria-label="Close"
            >
              ✕
            </button>
          </div>

          {/* Content */}
          <div className="p-4 overflow-y-auto max-h-[calc(90vh-140px)]">
            {/* Provider Selection */}
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-zinc-400 mb-2">AI Provider</label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {PROVIDERS.map(p => (
                    <button
                      key={p.id}
                      onClick={() => handleProviderChange(p.id)}
                      className={cn(
                        'p-3 rounded-lg border text-sm text-left transition',
                        provider === p.id
                          ? 'border-sky-500/50 bg-sky-500/10 text-sky-400'
                          : 'border-zinc-800 text-zinc-400 hover:border-zinc-700 hover:bg-zinc-800/30'
                      )}
                    >
                      <div className="font-medium">{p.name}</div>
                      <div className="text-xs text-zinc-500 mt-0.5">
                        {p.models.slice(0, 2).join(', ')}
                        {p.models.length > 2 && '...'}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Model Selection */}
              <div>
                <label className="block text-xs font-medium text-zinc-400 mb-2">
                  Model {isCustomProvider && <span className="text-zinc-500">(required)</span>}
                </label>
                {isCustomProvider ? (
                  <input
                    type="text"
                    value={model}
                    onChange={e => setModel(e.target.value)}
                    placeholder="e.g., gpt-4o, claude-3-sonnet, my-custom-model"
                    className="w-full h-10 rounded-lg border border-zinc-800 bg-zinc-900/40 px-3 text-sm text-zinc-200 outline-none transition placeholder:text-zinc-500 focus:border-sky-500/50 focus:bg-zinc-900/60"
                  />
                ) : (
                  <select
                    value={model}
                    onChange={e => setModel(e.target.value)}
                    className="w-full h-10 rounded-lg border border-zinc-800 bg-zinc-900/40 px-3 text-sm text-zinc-200 outline-none transition focus:border-sky-500/50 focus:bg-zinc-900/60"
                  >
                    {selectedProviderConfig?.models.map(m => (
                      <option key={m} value={m}>{m}</option>
                    ))}
                  </select>
                )}
              </div>

              {/* Custom endpoint/API key for custom provider */}
              {isCustomProvider && (
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-zinc-400 mb-1">
                      API Endpoint <span className="text-zinc-500">(required)</span>
                    </label>
                    <input
                      type="text"
                      value={customEndpoint}
                      onChange={e => setCustomEndpoint(e.target.value)}
                      placeholder="https://api.example.com/v1/chat/completions"
                      className="w-full h-10 rounded-lg border border-zinc-800 bg-zinc-900/40 px-3 text-sm text-zinc-200 outline-none transition placeholder:text-zinc-500 focus:border-sky-500/50 focus:bg-zinc-900/60"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-zinc-400 mb-1">
                      API Key <span className="text-zinc-500">(required)</span>
                    </label>
                    <input
                      type="password"
                      value={customApiKey}
                      onChange={e => setCustomApiKey(e.target.value)}
                      placeholder="Enter your API key"
                      className="w-full h-10 rounded-lg border border-zinc-800 bg-zinc-900/40 px-3 text-sm text-zinc-200 outline-none transition placeholder:text-zinc-500 focus:border-sky-500/50 focus:bg-zinc-900/60"
                    />
                  </div>
                </div>
              )}

              {/* Ollama endpoint */}
              {isOllama && (
                <div>
                  <label className="block text-xs font-medium text-zinc-400 mb-1">
                    Ollama Endpoint (optional)
                  </label>
                  <input
                    type="text"
                    value={customEndpoint}
                    onChange={e => setCustomEndpoint(e.target.value)}
                    placeholder="http://localhost:11434/api/chat"
                    className="w-full h-10 rounded-lg border border-zinc-800 bg-zinc-900/40 px-3 text-sm text-zinc-200 outline-none transition placeholder:text-zinc-500 focus:border-sky-500/50 focus:bg-zinc-900/60"
                  />
                </div>
              )}

              {/* Advanced options */}
              <button
                onClick={() => setShowAdvanced(!showAdvanced)}
                className="flex items-center gap-2 text-sm text-zinc-400 hover:text-zinc-200 transition"
              >
                <span>{showAdvanced ? '▲' : '▼'}</span>
                <span>Advanced options</span>
              </button>

              {showAdvanced && (
                <div className="space-y-4 pt-2 border-t border-zinc-800/40">
                  <div>
                    <label className="flex items-center justify-between text-sm text-zinc-300">
                      <span>Temperature</span>
                      <span className="text-xs text-zinc-500">{temperature.toFixed(1)}</span>
                    </label>
                    <input
                      type="range"
                      min="0"
                      max="2"
                      step="0.1"
                      value={temperature}
                      onChange={e => setTemperature(parseFloat(e.target.value))}
                      className="w-full h-2 bg-zinc-800 rounded-lg appearance-none accent-sky-500"
                    />
                    <p className="text-xs text-zinc-500 mt-1">Controls randomness. Lower = more focused, Higher = more creative.</p>
                  </div>

                  <div>
                    <label className="flex items-center justify-between text-sm text-zinc-300">
                      <span>Max tokens</span>
                      <span className="text-xs text-zinc-500">{maxTokens}</span>
                    </label>
                    <input
                      type="range"
                      min="50"
                      max="1000"
                      step="50"
                      value={maxTokens}
                      onChange={e => setMaxTokens(parseInt(e.target.value))}
                      className="w-full h-2 bg-zinc-800 rounded-lg appearance-none accent-sky-500"
                    />
                    <p className="text-xs text-zinc-500 mt-1">Maximum length of the generated narration.</p>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-400 mb-1">
                      Custom prompt (optional)
                    </label>
                    <textarea
                      value={customPrompt}
                      onChange={e => setCustomPrompt(e.target.value)}
                      rows={4}
                      placeholder="Use placeholders: {chapterTitle}, {chapterDescription}, {repoName}, {commits}"
                      className="w-full rounded-lg border border-zinc-800 bg-zinc-900/40 px-3 py-2 text-sm text-zinc-200 outline-none transition placeholder:text-zinc-500 focus:border-sky-500/50 focus:bg-zinc-900/60 font-mono text-xs"
                    />
                    <p className="text-xs text-zinc-500 mt-1">Override the default prompt. Leave empty to use the built-in template.</p>
                  </div>
                </div>
              )}

              {/* Current content preview */}
              <div className="pt-4 border-t border-zinc-800/40">
                <label className="block text-xs font-medium text-zinc-400 mb-1">
                  Current narration
                </label>
                <div className="p-3 rounded-lg border border-zinc-800 bg-zinc-900/30 max-h-40 overflow-y-auto">
                  <p className="text-sm text-zinc-300 whitespace-pre-wrap">{currentContent || '(empty)'}</p>
                </div>
              </div>

              {/* Result preview */}
              {result && (
                <div className="pt-4 border-t border-zinc-800/40">
                  <div className="flex items-center justify-between mb-2">
                    <label className="block text-xs font-medium text-zinc-400">
                      Generated narration ({result.generatedBy === 'AI' ? '✨ AI' : result.generatedBy === 'DETERMINISTIC' ? '📝 Template' : '❌ Error'})
                    </label>
                    {result.error && (
                      <span className="text-xs text-red-400 flex items-center gap-1">
                        ⚠ {result.error}
                      </span>
                    )}
                  </div>
                  <div className="p-3 rounded-lg border border-zinc-800 bg-zinc-900/30 max-h-40 overflow-y-auto">
                    <p className="text-sm text-zinc-300 whitespace-pre-wrap">{result.content}</p>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Footer actions */}
          <div className="flex items-center justify-end gap-3 p-4 border-t border-zinc-800 bg-zinc-950/50">
            <button
              onClick={handleCancel}
              className="px-4 py-2 text-sm rounded-lg border border-zinc-800 bg-zinc-800/30 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700 transition"
            >
              Cancel
            </button>
            {result ? (
              <button
                onClick={handleApply}
                disabled={isLoading}
                className="px-4 py-2 text-sm rounded-lg bg-emerald-500/10 border border-emerald-500/50 text-emerald-400 hover:bg-emerald-500/20 transition disabled:opacity-50"
              >
                Apply & Close
              </button>
            ) : (
              <button
                onClick={handleRegenerate}
                disabled={isLoading}
                className="px-4 py-2 text-sm rounded-lg bg-sky-500/10 border border-sky-500/50 text-sky-400 hover:bg-sky-500/20 transition disabled:opacity-50 flex items-center gap-2"
              >
                {isLoading ? (
                  <>
                    <span className="animate-spin">⟳</span>
                    Generating...
                  </>
                ) : (
                  'Generate'
                )}
              </button>
            )}
          </div>
        </div>
        </div>
      )}
    </div>
  );
}