import { config } from 'dotenv'
config({ path: '.env.local', quiet: true })
import { Sandbox } from '@vercel/sandbox'
import { writeFileSync } from 'node:fs'

function log(name: string, content: string) {
  try { writeFileSync(name, content) } catch {}
}

async function main() {
  log('quickstart-status.txt', 'creating sandbox...')
  const sandbox = await Sandbox.getOrCreate({ name: 'my-sandbox-070835', persistent: true, networkPolicy: 'deny-all' })
  log('quickstart-status.txt', 'sandbox created; enforcing network policy...')
  await sandbox.updateNetworkPolicy('deny-all')
  log('quickstart-status.txt', 'running echo...')
  try {
    const result = await sandbox.runCommand('echo', ['Hello from generated code'])
    if (result.exitCode !== 0) throw new Error(await result.stderr())
    const out = (await result.stdout()).trim()
    log('quickstart-result.txt', out)
    log('quickstart-status.txt', 'done: ' + out)
    console.log(out)
  } finally {
    await sandbox.stop()
  }
}

main().catch((error: any) => {
  log('quickstart-error.txt', String(error?.stack || error))
  log('quickstart-status.txt', 'error: ' + String(error?.message || error))
  console.error(error)
  process.exitCode = 1
})
