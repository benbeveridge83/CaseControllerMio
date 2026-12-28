// Runtime adapter: assembles BridgeDeps from an injected environment.
//
// This module owns no secrets and reads no real records. Config and adapters are
// injected by the caller (edge function / Klein Bridge), so the same worker runs
// against real or synthetic dependencies.

import type { BridgeDeps, SupabaseAdapter, DeepSeekAdapter, OcrAdapter } from '../bridge/adapters.ts';
import type { BridgeConfig } from '../bridge/config.ts';
import type { ProgressSink } from '../bridge/types.ts';

export interface ModelPricing {
  /** USD per million input tokens. */
  inputPerM: number;
  /** USD per million output tokens. */
  outputPerM: number;
}

// Pricing the runtime uses to reserve a conservative maximum cost before a model
// request is dispatched. This must stay in sync with the frozen bridge's
// MODEL_PRICING (lib/bridge/run.ts); a model absent here has an unbounded maximum
// request cost and is rejected fail-closed before any model call.
export const RUNTIME_MODEL_PRICING: Record<string, ModelPricing> = {
  'deepseek/deepseek-v4.1-flash-1214': { inputPerM: 0.27, outputPerM: 1.1 },
};

export function priceForModel(model: string): ModelPricing | undefined {
  return RUNTIME_MODEL_PRICING[model];
}

// Runtime model adapter: the bridge's DeepSeekAdapter plus the enforceable
// output-token ceiling the pre-dispatch reservation guard requires. The ceiling
// is what the adapter guarantees to clamp `max_tokens` to on the upstream call.
export interface RuntimeModelAdapter extends DeepSeekAdapter {
  readonly maxOutputTokens: number;
}

export interface RuntimeDeps {
  config: BridgeConfig;
  supabase: SupabaseAdapter;
  model: DeepSeekAdapter;
  ocr: OcrAdapter;
  onProgress?: ProgressSink;
  now?: () => number;
  digest?: (data: Uint8Array) => Promise<string>;
}

const noop = () => {};

// Real SHA-256 digest (WebCrypto). The default is a real implementation; an empty
// digest is never silently substituted.
async function sha256Hex(data: Uint8Array): Promise<string> {
  const cryptoObj = (globalThis as { crypto?: { subtle?: { digest(alg: string, data: Uint8Array): Promise<ArrayBuffer> } } }).crypto;
  if (!cryptoObj?.subtle) throw new Error('SHA-256 digest requires a WebCrypto runtime; provide a digest implementation');
  const buf = await cryptoObj.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function makeRuntimeDeps(rt: RuntimeDeps): BridgeDeps {
  return {
    config: rt.config,
    supabase: rt.supabase,
    model: rt.model,
    ocr: rt.ocr,
    onProgress: rt.onProgress ?? noop,
    now: rt.now ?? (() => Date.now()),
    digest: rt.digest ?? sha256Hex,
  };
}
