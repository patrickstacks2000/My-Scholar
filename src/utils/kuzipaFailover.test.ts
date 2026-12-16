import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AllKuzipaProvidersFailedError,
  callKuzipaProviderChain,
  getKuzipaProviderStatus,
  KUZIPA_PROVIDER_TIMEOUT_MS,
  resolveOpenAiCompatibleTarget,
} from './kuzipaFailover';

test('getKuzipaProviderStatus detects Gemini, Groq, OpenAI, and OpenRouter keys', () => {
  assert.deepEqual(getKuzipaProviderStatus({}), {
    configured: false,
    liveVoiceConfigured: false,
    providers: { gemini: false, groq: false, openai: false, openrouter: false },
  });

  assert.deepEqual(
    getKuzipaProviderStatus({ GROQ_API_KEY: 'gsk_test_123' }),
    {
      configured: true,
      liveVoiceConfigured: false,
      providers: { gemini: false, groq: true, openai: false, openrouter: false },
    }
  );

  assert.deepEqual(
    getKuzipaProviderStatus({ OPENAI_API_KEY: 'sk-or-v1-abc' }),
    {
      configured: true,
      liveVoiceConfigured: false,
      providers: { gemini: false, groq: false, openai: false, openrouter: true },
    }
  );
});

test('resolveOpenAiCompatibleTarget routes sk-or- keys to OpenRouter and standard keys to OpenAI', () => {
  const openRouterTarget = resolveOpenAiCompatibleTarget({
    OPENAI_API_KEY: 'sk-or-v1-example',
    APP_URL: 'https://myscholar.example',
  });
  assert.equal(openRouterTarget?.provider, 'openrouter');
  assert.equal(openRouterTarget?.endpointUrl, 'https://openrouter.ai/api/v1/chat/completions');
  assert.equal(openRouterTarget?.model, 'openai/gpt-4o-mini');

  const openAiTarget = resolveOpenAiCompatibleTarget({
    OPENAI_API_KEY: 'sk-proj-example',
  });
  assert.equal(openAiTarget?.provider, 'openai');
  assert.equal(openAiTarget?.endpointUrl, 'https://api.openai.com/v1/chat/completions');
  assert.equal(openAiTarget?.model, 'gpt-4o-mini');
});

test('callKuzipaProviderChain falls back from Gemini -> Groq -> OpenAI on failures and timeouts', async () => {
  const geminiModelsTried: string[] = [];
  const fetchCalls: string[] = [];

  const result = await callKuzipaProviderChain({
    systemInstruction: 'Be helpful.',
    historyTurns: [{ role: 'user', text: 'Hi' }],
    userPrompt: 'What is inflation?',
    perProviderTimeoutMs: 60,
    env: {
      GEMINI_API_KEY: 'gem-key',
      GROQ_API_KEY: 'gsk-key',
      OPENAI_API_KEY: 'sk-key',
    },
    callGemini: async ({ model, signal }) => {
      geminiModelsTried.push(model);
      if (model === 'gemini-4-hydrogen') {
        throw new Error('429 RESOURCE_EXHAUSTED');
      }
      // Simulate slow secondary Gemini model exceeding 60ms timeout
      return await new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('Timed out', 'AbortError')));
      });
    },
    fetchImpl: async (url) => {
      const targetUrl = String(url);
      fetchCalls.push(targetUrl);
      if (targetUrl.includes('groq.com')) {
        return new Response(JSON.stringify({ error: { message: 'Groq rate limit' } }), {
          status: 429,
        });
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: 'Inflation is a sustained rise in prices.' } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    },
  });

  assert.deepEqual(geminiModelsTried, ['gemini-4-hydrogen', 'gemini-3.5-flash-lite']);
  assert.deepEqual(fetchCalls, [
    'https://api.groq.com/openai/v1/chat/completions',
    'https://api.openai.com/v1/chat/completions',
  ]);
  assert.equal(result.provider, 'openai');
  assert.equal(result.model, 'gpt-4o-mini');
  assert.equal(result.providerLabel, 'OpenAI · gpt-4o-mini');
  assert.equal(result.fallbackUsed, true);
  assert.equal(result.reply, 'Inflation is a sustained rise in prices.');
});

test('callKuzipaProviderChain uses Groq directly when Gemini fails with 503', async () => {
  const result = await callKuzipaProviderChain({
    systemInstruction: 'Be helpful.',
    historyTurns: [],
    userPrompt: 'Explain opportunity cost.',
    env: {
      GEMINI_API_KEY: 'gem-key',
      GROQ_API_KEY: 'gsk-key',
    },
    callGemini: async () => {
      throw new Error('503 UNAVAILABLE');
    },
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: 'Opportunity cost is the next best alternative foregone.' } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      ),
  });

  assert.equal(result.provider, 'groq');
  assert.equal(result.model, 'llama-3.1-8b-instant');
  assert.equal(result.providerLabel, 'Groq · llama-3.1-8b-instant');
  assert.equal(result.fallbackUsed, true);
});

test('callKuzipaProviderChain throws retryable AllKuzipaProvidersFailedError when all providers fail', async () => {
  await assert.rejects(
    () =>
      callKuzipaProviderChain({
        systemInstruction: 'Be helpful.',
        historyTurns: [],
        userPrompt: 'Hello?',
        env: {
          GEMINI_API_KEY: 'gem-key',
          GROQ_API_KEY: 'gsk-key',
        },
        callGemini: async () => {
          throw new Error('503 UNAVAILABLE');
        },
        fetchImpl: async () => new Response('Bad gateway', { status: 502 }),
      }),
    (err: unknown) => {
      assert.ok(err instanceof AllKuzipaProvidersFailedError);
      assert.equal(err.status, 503);
      assert.equal(err.retryable, true);
      assert.equal(err.attemptedProviders.length, 3);
      return true;
    }
  );
});

test('KUZIPA_PROVIDER_TIMEOUT_MS stays within 8-10s and skips Groq cleanly when key is missing', async () => {
  assert.ok(KUZIPA_PROVIDER_TIMEOUT_MS >= 8_000 && KUZIPA_PROVIDER_TIMEOUT_MS <= 10_000);

  const fetchCalls: string[] = [];
  const result = await callKuzipaProviderChain({
    systemInstruction: 'Be helpful.',
    historyTurns: [],
    userPrompt: 'Summarize opportunity cost.',
    env: {
      GEMINI_API_KEY: 'gem-key',
      GROQ_API_KEY: '',
      OPENAI_API_KEY: 'sk-proj-test',
    },
    callGemini: async () => {
      throw new Error('429 RESOURCE_EXHAUSTED');
    },
    fetchImpl: async (url) => {
      fetchCalls.push(String(url));
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: 'Opportunity cost is the next best alternative foregone.' } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    },
  });

  assert.deepEqual(fetchCalls, ['https://api.openai.com/v1/chat/completions']);
  assert.equal(result.provider, 'openai');
});
