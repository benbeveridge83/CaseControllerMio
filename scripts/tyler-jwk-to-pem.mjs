// Convert an RSA JWK (from .NET RSAParameters) to a PKCS#8 PEM private key.
// Used to export the Tyler signing key for Vercel when openssl cannot read the
// PFX (Windows-generated SHA-1 MAC). Reads a JWK JSON file, writes a PEM.
import { createPrivateKey } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'

const jwkPath = process.argv[2]
const outPath = process.argv[3]
if (!jwkPath || !outPath) {
  console.error('Usage: node scripts/tyler-jwk-to-pem.mjs <jwk.json> <out.pem>')
  process.exit(2)
}
const jwk = JSON.parse(readFileSync(jwkPath, 'utf8'))
const key = createPrivateKey({ key: jwk, format: 'jwk' })
const pem = key.export({ format: 'pem', type: 'pkcs8' })
writeFileSync(outPath, pem)
console.log('wrote ' + outPath + ' (pkcs8, ' + key.asymmetricKeyType + ')')
