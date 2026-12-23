// PLAUD CLI transport.
//
// PLAUD exposes personal recordings via a supported CLI (`@plaud-ai/cli`) that
// does browser OAuth (`plaud login`) and talks to the REST API at
// `https://platform.plaud.ai/developer/api`. Tokens are stored on the worker at
// `~/.plaud/tokens.json` and refreshed by the CLI — Mio never stores raw tokens.
//
// This module wraps `execFile('plaud', ...)` so the adapter is testable with an
// injected transport and the CLI path is configurable via PLAUD_CLI_PATH.

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export function createPlaudCli({ bin = 'plaud', timeout = 30000, maxBuffer = 16 * 1024 * 1024 } = {}) {
  async function run(args) {
    const { stdout, stderr } = await execFileAsync(bin, args, { timeout, maxBuffer })
    if (stderr) throw Object.assign(new Error(String(stderr).trim() || `plaud ${args[0]} failed.`), { code: 'PLAUD_CLI_FAILED' })
    return String(stdout || '').trim()
  }

  async function runJson(args) {
    const out = await run(args)
    if (!out) return null
    try { return JSON.parse(out) } catch {
      throw Object.assign(new Error(`plaud ${args[0]} did not return JSON.`), { code: 'PLAUD_BAD_PAYLOAD' })
    }
  }

  return Object.freeze({ run, runJson })
}
