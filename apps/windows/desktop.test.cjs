const assert = require('node:assert/strict')
const { generateKeyPairSync, sign } = require('node:crypto')
const { test } = require('node:test')
const { authorize, callbackUrl } = require('./oauth.cjs')
const { activity, frame } = require('./discord.cjs')
const { matchesProvider, verifyManifest } = require('./updates.cjs')

test('a verified public playlist gets a catalog link and revoked visibility removes it', () => {
  const playlist = { id: 'b5516f54-44ee-4631-82fe-46cffe84be34', name: 'Publiczna lista' }
  const settings = { discordEnabled: true, discordArtist: true, discordTitle: true, discordCover: true,
    discordProgress: true, discordPlaylistName: true, discordPlaylistButton: true }
  const song = { playing: true, title: 'Track', artist: 'Artist', duration: 170, offset: 20,
    cover: 'https://i.ytimg.com/vi/abc/hqdefault.jpg?secret_token=ignored' }
  const publicActivity = activity({ ...song, playlist }, settings, 800000)
  assert.equal(publicActivity.type, 2)
  assert.deepEqual(publicActivity.timestamps, { start: 780, end: 950 })
  assert.equal(publicActivity.buttons[1].url,
    'https://snipergames.github.io/MixStream/?view=public&playlist=' + playlist.id)
  assert.equal(publicActivity.assets.large_text, playlist.name)
  assert.equal(new URL(publicActivity.assets.large_image).search, '')
  const privateActivity = activity({ ...song, playing: false, playlist: { id: 'private-id', name: 'Private' } }, settings)
  assert.equal(privateActivity.buttons.length, 1)
  assert.equal(privateActivity.timestamps, undefined)
  assert.doesNotMatch(JSON.stringify(privateActivity), /Private|secret_token|private-id/)
  assert.equal(activity(song, { ...settings, discordEnabled: false }), null)
  const packet = frame(1, publicActivity)
  assert.equal(packet.readUInt32LE(4), packet.length - 8)
  assert.deepEqual(JSON.parse(packet.subarray(8)), publicActivity)
})

test('the OAuth listener returns the code only on its explicit loopback callback', async () => {
  const code = '00000000-0000-4000-8000-000000000001'
  let foregrounded = false
  const received = await authorize('https://example.com/authorize', {
    timeout: 5000,
    openExternal: async url => {
      assert.equal(url, 'https://example.com/authorize')
      assert.equal((await fetch(new URL('/unrelated', callbackUrl))).status, 404)
      assert.equal((await fetch(callbackUrl)).status, 400)
      const callback = await fetch(callbackUrl + '?code=' + code)
      assert.equal(callback.status, 200)
      assert.doesNotMatch(await callback.text(), new RegExp(code))
    },
    showWindow: () => { foregrounded = true },
  })
  assert.equal(received, code)
  assert.equal(foregrounded, true)
})

test('tampered manifests or changed installer metadata cannot be approved', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const sha512 = Buffer.alloc(64, 42).toString('base64')
  const name = 'MixStream-Windows-Setup-1.0.1.exe'
  const yaml = Buffer.from('version: 1.0.1\nfiles:\n  - url: ' + name + '\n    sha512: ' +
    sha512 + '\npath: ' + name + '\nsha512: ' + sha512 + '\n')
  const signature = sign(null, yaml, privateKey)
  const approved = verifyManifest(yaml, signature, publicKey)
  assert.ok(matchesProvider({ version: '1.0.1', files: [{ url: name, sha512 }] }, approved))
  assert.ok(!matchesProvider({ version: '1.0.1', files: [{ url: name, sha512: 'unknown' }] }, approved))
  assert.throws(() => verifyManifest(Buffer.concat([yaml, Buffer.from('# modified\n')]), signature, publicKey), /update_signature/)
})
