// Fail-closed configuration guard.
//
// The Bridge only ever receives credential PRESENCE flags and the (non-secret)
// Supabase URL host. It never reads, logs, or returns secret values. Any missing
// credential or a database host that does not match the intended project causes
// the job to fail closed before any network or model work is attempted.

export interface BridgeConfig {
  /** Full Supabase URL. The hostname is inspected; the path/keys are not. */
  supabaseUrl: string;
  /** True iff a Supabase service/relay credential is present (value never read). */
  hasSupabaseCredential: boolean;
  /** True iff a gateway (AI_GATEWAY_API_KEY or Vercel OIDC) credential is present. */
  hasGatewayCredential: boolean;
  /** True iff an OCR endpoint is configured (optional until a scanned PDF appears). */
  hasOcrService: boolean;
  /** The exact hostname the job must target. */
  intendedSupabaseHost: string;
  model: string;
  maxSourceChars: number;
  maxOutputTokens: number;
  reasoningEffort: string;
}

export type ConfigErrorCode =
  | 'MISSING_SUPABASE_CREDENTIAL'
  | 'MISSING_GATEWAY_CREDENTIAL'
  | 'INVALID_SUPABASE_URL'
  | 'DB_MISMATCH'
  | 'OCR_REQUIRED';

export interface ConfigCheckResult {
  ok: boolean;
  error?: ConfigErrorCode;
  message?: string;
}

export function checkConfig(cfg: BridgeConfig): ConfigCheckResult {
  if (!cfg.hasSupabaseCredential) {
    return { ok: false, error: 'MISSING_SUPABASE_CREDENTIAL', message: 'Supabase credential is not present.' };
  }
  if (!cfg.hasGatewayCredential) {
    return { ok: false, error: 'MISSING_GATEWAY_CREDENTIAL', message: 'AI gateway credential is not present.' };
  }
  let host = '';
  try {
    host = new URL(cfg.supabaseUrl).hostname;
  } catch {
    return { ok: false, error: 'INVALID_SUPABASE_URL', message: 'SUPABASE_URL is not a valid URL.' };
  }
  if (host !== cfg.intendedSupabaseHost) {
    return {
      ok: false,
      error: 'DB_MISMATCH',
      message: `SUPABASE_URL host "${host}" does not match intended "${cfg.intendedSupabaseHost}".`,
    };
  }
  return { ok: true };
}

// The exact intended production host the argument tables live in. This is the
// only host the Bridge will accept; any other host fails closed.
export const INTENDED_SUPABASE_HOST = 'vnnkxqpyndidnjbrbywz.supabase.co';
