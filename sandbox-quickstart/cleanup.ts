import { config } from 'dotenv'
config({ path: '.env.local', quiet: true })
import { Sandbox } from '@vercel/sandbox'
import { writeFileSync } from 'node:fs'

async function main() {
  try {
    const sandbox = await Sandbox.get({ name: 'my-sandbox-070835' })
    if (!sandbox) { writeFileSync('cleanup-status.txt', 'not found (already cleaned)'); console.log('not found'); return }
    await sandbox.delete()
    writeFileSync('cleanup-status.txt', 'deleted my-sandbox-070835')
    console.log('deleted')
  } catch (e: any) {
    writeFileSync('cleanup-status.txt', 'error: ' + String(e?.message || e))
    console.error(e)
    process.exitCode = 1
  }
}
main()
