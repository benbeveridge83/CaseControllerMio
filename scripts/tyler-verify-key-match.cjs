// Verify the exported private key's public half matches the certificate
// (private-key match check). Reads the PEM files from a fixed temp location and
// prints MATCH/MISMATCH. No args, no secrets printed.
const c = require('crypto')
const f = require('fs')
const key = c.createPrivateKey(f.readFileSync('C:/Users/bever/.cline/data/workspaces/chat/_tmp/key.pem'))
const cert = new c.X509Certificate(f.readFileSync('C:/Users/bever/.cline/data/workspaces/chat/_tmp/cert.pem'))
const keyMod = key.export({ format: 'jwk' }).n
const certMod = cert.publicKey.export({ format: 'jwk' }).n
console.log('PRIVATE KEY MATCHES CERTIFICATE: ' + (keyMod === certMod))
