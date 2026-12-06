/**
 * LLM provider adapters. Each adapter takes the mapping prompt and returns
 * the model's raw text response. `fetchImpl` is injectable for tests.
 *
 * Only prompt text (labels) is sent; no user data ever leaves the device.
 */

import type { AiSettings, ProviderId } from './types';

export class AiProviderError extends Error {
  readonly status: number | undefined;

  constructor(message: string, status?: number) {
    super(message);
    this.name = 'AiProviderError';
    this.status = status;
  }
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

interface PromptParts {
  system: string;
  user: string;
}

async function readErrorBody(response: Response): Promise<string> {
  try {
    const text = await response.text();
    return text.slice(0, 300);
  } catch {
    return '';
  }
}

async function callOpenAI(
  settings: AiSettings,
  prompt: PromptParts,
  fetchImpl: FetchLike,
): Promise<string> {
  const response = await fetchImpl('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${settings.apiKey}`,
    },
    body: JSON.stringify({
      model: settings.model,
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: prompt.system },
        { role: 'user', content: prompt.user },
      ],
    }),
  });
  if (!response.ok) {
    throw new AiProviderError(
      `OpenAI request failed (${response.status}): ${await readErrorBody(response)}`,
      response.status,
    );
  }
  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new AiProviderError('OpenAI returned no content');
  return content;
}

async function callAnthropic(
  settings: AiSettings,
  prompt: PromptParts,
  fetchImpl: FetchLike,
): Promise<string> {
  const response = await fetchImpl('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': settings.apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: settings.model,
      max_tokens: 2048,
      temperature: 0,
      system: prompt.system,
      messages: [{ role: 'user', content: prompt.user }],
    }),
  });
  if (!response.ok) {
    throw new AiProviderError(
      `Anthropic request failed (${response.status}): ${await readErrorBody(response)}`,
      response.status,
    );
  }
  const data = (await response.json()) as {
    content?: Array<{ type?: string; text?: string }>;
  };
  const text = data.content
    ?.filter((part) => part.type === 'text')
    .map((part) => part.text ?? '')
    .join('');
  if (!text) throw new AiProviderError('Anthropic returned no content');
  return text;
}

async function callGoogle(
  settings: AiSettings,
  prompt: PromptParts,
  fetchImpl: FetchLike,
): Promise<string> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(settings.model)}:generateContent`;
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': settings.apiKey,
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: prompt.system }] },
      contents: [{ role: 'user', parts: [{ text: prompt.user }] }],
      generationConfig: {
        temperature: 0,
        responseMimeType: 'application/json',
      },
    }),
  });
  if (!response.ok) {
    throw new AiProviderError(
      `Google request failed (${response.status}): ${await readErrorBody(response)}`,
      response.status,
    );
  }
  const data = (await response.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const text = data.candidates?.[0]?.content?.parts
    ?.map((part) => part.text ?? '')
    .join('');
  if (!text) throw new AiProviderError('Google returned no content');
  return text;
}

const ADAPTERS: Record<
  ProviderId,
  (settings: AiSettings, prompt: PromptParts, fetchImpl: FetchLike) => Promise<string>
> = {
  openai: callOpenAI,
  anthropic: callAnthropic,
  google: callGoogle,
};

export function callProvider(
  settings: AiSettings,
  prompt: PromptParts,
  fetchImpl: FetchLike = fetch,
): Promise<string> {
  const adapter = ADAPTERS[settings.provider];
  if (!adapter) throw new AiProviderError(`Unknown provider: ${settings.provider}`);
  return adapter(settings, prompt, fetchImpl);
}
