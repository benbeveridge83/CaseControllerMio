// Runtime adapter: assembles BridgeDeps from an injected environment.
//
// This module owns no secrets and reads no real records. Config and adapters are
// injected by the caller (edge function / Klein Bridge), so the same worker runs
// against real or synthetic dependencies.

import type { BridgeDeps, SupabaseAdapter, DeepSeekAdapter, OcrAdapter } from '../bridge/adapters.ts';
import type { BridgeConfig } from '../bridge/config.ts';
import type { ProgressSink } from '../bridge/types.ts';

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

export function makeRuntimeDeps(rt: RuntimeDeps): BridgeDeps {
  return {
    config: rt.config,
    supabase: rt.supabase,
    model: rt.model,
    ocr: rt.ocr,
    onProgress: rt.onProgress ?? noop,
    now: rt.now ?? (() => Date.now()),
    digest: rt.digest ?? (async () => ''),
  };
}
