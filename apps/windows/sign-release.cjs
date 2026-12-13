const { createPrivateKey, createPublicKey, sign } = require('node:crypto')
const { readFileSync, writeFileSync, appendFileSync } = require('node:fs')
const { join } = require('node:path')
const { verifyManifest } = require('./updates.cjs')

const folder = process.argv[2] ?? 'release'
const encoded = process.env.MIXSTREAM_WINDOWS_UPDATE_KEY
if (!encoded) throw new Error('Missing MIXSTREAM_WINDOWS_UPDATE_KEY')
const key = createPrivateKey(Buffer.from(encoded, 'base64'))
if (key.asymmetricKeyType !== 'ed25519') throw new Error('Expected an Ed25519 signing key')
const config = JSON.parse(readFileSync('dist/desktop-config.json', 'utf8'))
if (config.testFeed && process.env.MIXSTREAM_SIGN_TEST_FEED !== 'true') throw new Error('Test feed present in release build')
const manifest = join(folder, 'latest.yml')
if (process.env.MIXSTREAM_RELEASE_NOTES) {
  appendFileSync(manifest, '\nreleaseNotes: ' + JSON.stringify(process.env.MIXSTREAM_RELEASE_NOTES) + '\n')
}
const data = readFileSync(manifest)
const signature = sign(null, data, key)
verifyManifest(data, signature, createPublicKey(config.updatePublicKey))
writeFileSync(manifest + '.sig', signature)
