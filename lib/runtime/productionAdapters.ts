// Secured production adapters for DeepSeek and OCR, wiring the runtime worker's
// injected adapter contracts to the real services. Secrets are read from the
// environment (Vercel OIDC token / AI_GATEWAY_API_KEY) and never logged or stored.

import type { DeepSeekAdapter, OcrAdapter } from '../bridge/adapters.ts';
import type { OcrResponse } from '../bridge/ocr.ts';
import type { CancellationSignal } from '../bridge/types.ts';
import { resolveConfig, resolveAuth } from '../paralegal/providers.js';
import { readVercelOidcToken } from '../paralegal/oidc.js';

// Vercel AI Gateway OpenAI-compatible chat-completions endpoint.
const GATEWAY_CHAT_URL = 'https://ai-gateway.vercel.sh/v1/chat/completions';

export interface DeepSeekAdapterOptions {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  model?: string;
}

export function makeDeepSeekAdapter(opts: DeepSeekAdapterOptions = {}): DeepSeekAdapter {
  const env = opts.env ?? process.env;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const model = opts.model ?? env.DEEPSEEK_MODEL ?? 'deepseek/deepseek-v4.1-flash-1214';

  return {
    async chat(system, input, signal) {
      signal.throwIfCancelled();
      const config = resolveConfig({ model, env });
      const auth = await resolveAuth(config, { env, fetchImpl });
      if (auth.mode === 'none') throw new Error('AI provider is not configured: ' + (auth.error ?? 'no credential'));

      const res = await fetchImpl(GATEWAY_CHAT_URL, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${auth.token}`,
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: input },
          ],
        }),
      });

      if (!res.ok) {
        throw new Error('DeepSeek gateway request failed: HTTP ' + res.status);
      }
      const json: any = await res.json();
      const text = String(json?.choices?.[0]?.message?.content ?? '').trim();
      const usage = json?.usage ?? {};
      return {
        text,
        inputTokens: Number(usage.prompt_tokens) || 0,
        outputTokens: Number(usage.completion_tokens) || 0,
      };
    },
  };
}

export interface OcrAdapterOptions {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  /** OCR service endpoint; falls back to OCR_ENDPOINT env. */
  endpoint?: string;
}

export function makeOcrAdapter(opts: OcrAdapterOptions = {}): OcrAdapter {
  const env = opts.env ?? process.env;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const endpoint = opts.endpoint ?? env.OCR_ENDPOINT ?? '';

  return {
    async extract(req, signal) {
      signal.throwIfCancelled();
      if (!endpoint) throw Object.assign(new Error('OCR service is not configured (OCR_ENDPOINT missing).'), { retryable: false });
      const res = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(req),
      });
      if (!res.ok) {
        throw Object.assign(new Error('OCR request failed: HTTP ' + res.status), { retryable: res.status >= 500 });
      }
      const json: any = await res.json();
      const out: OcrResponse = {
        pages: (json?.pages as Record<string, string>) ?? {},
        documentSha256: json?.documentSha256,
        warning: json?.warning,
      };
      return out;
    },
  };
}

// Re-export the OIDC reader so the production wiring can detect auth availability.
export { readVercelOidcToken };
