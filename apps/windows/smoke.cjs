const assert = require('node:assert/strict')
const { _electron } = require('playwright')
const { expect } = require('@playwright/test')
const { createHash } = require('node:crypto')
const { resolve } = require('node:path')
const { wrappedHistory } = require('../../tests/wrapped-history.cjs')
const history = wrappedHistory()

async function verifyGoogleSignIn(electron, page, callbackUrl) {
  const accountId = '51000000-0000-4000-8000-000000000001'
  const code = '65000000-0000-4000-8000-000000000001'
  const api = 'https://cxcxzurtdyzefbqlijua.supabase.co'
  const authStorageKey = 'sb-cxcxzurtdyzefbqlijua-auth-token'
  // The installed app forwards HTTPS through Electron's session rather than the page's network.
  await electron.evaluate(({ session, shell }, { api, accountId, history }) => {
    shell.openExternal = async url => { globalThis.testAuthorizationUrl = url }
    const profile = session.fromPartition('persist:mixstream')
    const upstream = profile.fetch.bind(profile)
    profile.fetch = async (request, options) => {
      const url = new URL(request.url)
      if (url.origin !== api) return upstream(request, options)
      const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' }
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
      if (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'pkce') {
        globalThis.testExchange = await request.json()
        return Response.json({
          access_token: 'fixture', refresh_token: 'fixture-refresh', token_type: 'bearer', expires_in: 3600,
          user: { id: accountId, email: 'test@example.invalid', aud: 'authenticated' },
        }, { headers })
      }
      if (url.pathname === '/rest/v1/music_state' && request.headers.get('authorization') === 'Bearer fixture') {
        return Response.json([{ version: 1, state: { playlists: [
          { id: '55000000-0000-4000-8000-000000000001', name: 'Playlista z konta testowego', tracks: [] },
        ] } }], { headers })
      }
      if (request.headers.get('authorization') === 'Bearer fixture') {
        if (url.pathname === '/rest/v1/listening_preferences') return Response.json([history.preferences], { headers })
        if (url.pathname === '/rest/v1/listening_events') return Response.json(history.events, { headers })
      }
      return new Response(null, { status: 404, headers })
    }
  }, { api, accountId, history })
  await page.getByRole('button', { name: 'Zaloguj przez Google', exact: true }).click()
  const captureUrl = () => electron.evaluate(() => globalThis.testAuthorizationUrl)
  await expect.poll(captureUrl, { timeout: 10000 }).toMatch(/^https:\/\//)
  const authorize = new URL(await captureUrl())
  assert.equal(authorize.origin, api)
  assert.equal(authorize.pathname, '/auth/v1/authorize')
  assert.equal(authorize.searchParams.get('provider'), 'google')
  assert.equal(authorize.searchParams.get('redirect_to'), callbackUrl)
  assert.equal(authorize.searchParams.get('code_challenge_method'), 's256')
  assert.match(authorize.searchParams.get('code_challenge'), /^[a-z0-9_-]{43}$/i)

  const response = await fetch(callbackUrl + '?code=' + code)
  assert.equal(response.status, 200)
  await response.text()
  const captureExchange = () => electron.evaluate(() => globalThis.testExchange)
  await expect.poll(captureExchange, { timeout: 10000 }).toMatchObject({ auth_code: code })
  const { code_verifier: verifier } = await captureExchange()
  assert.equal(createHash('sha256').update(verifier).digest('base64url'), authorize.searchParams.get('code_challenge'))
  await expect(page.getByText('Zsynchronizowano', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Playlista z konta testowego', exact: true }).first()).toBeVisible()
  const stored = await page.evaluate(key => window.mixstreamDesktop.storage.getItem(key), authStorageKey)
  assert.equal(JSON.parse(stored).user.id, accountId)
  assert.equal(await page.evaluate(key => window.mixstreamDesktop.storage.getItem(key + '-flows-code-verifier'), authStorageKey), null)
  await page.evaluate(({ accountId, trackKey, metadata }) => {
    localStorage.setItem('mixstream.track-details.v1.' + accountId, JSON.stringify({
      [trackKey]: { value: metadata, savedAt: Date.now() },
    }))
  }, { accountId, trackKey: history.trackKey, metadata: history.metadata })
  await page.reload()
  await expect(page.getByText('Zsynchronizowano', { exact: true })).toBeVisible()
}

async function verifyWrappedAudio(page) {
  await page.evaluate(() => {
    localStorage.removeItem('mixstream.wrapped.sound')
    const AudioElement = window.Audio
    window.Audio = class extends AudioElement {
      constructor(...args) {
        super(...args)
        window.testWrappedAudio = this
      }
    }
  })
  const readAudio = () => page.evaluate(() => {
    const audio = window.testWrappedAudio
    return audio && { time: audio.currentTime, paused: audio.paused, src: audio.currentSrc }
  })
  await page.getByRole('button', { name: 'Statystyki', exact: true }).click()
  await page.getByRole('button', { name: 'Odkryj swój Wrapped', exact: true }).click()
  const wrapped = page.getByRole('dialog')
  await expect.poll(async () => (await readAudio())?.time ?? 0, { timeout: 10000 }).toBeGreaterThan(0.1)
  assert.match((await readAudio()).src, /^https:\/\/io\.github\.snipergames\.mixstream\/assets\/wrapped-pulse-.*\.mp3$/)
  await wrapped.getByRole('button', { name: 'Wycisz muzykę tła. Pulse Circuit', exact: true }).click()
  await expect.poll(async () => (await readAudio())?.paused).toBe(true)
  const stoppedAt = (await readAudio()).time
  await wrapped.getByRole('button', { name: 'Włącz muzykę tła. Pulse Circuit', exact: true }).click()
  await expect.poll(async () => (await readAudio())?.time ?? 0).toBeGreaterThan(stoppedAt + 0.1)
  await wrapped.getByRole('button', { name: 'Zamknij', exact: true }).click()
  await expect.poll(async () => (await readAudio())?.paused).toBe(true)
  await page.getByRole('button', { name: 'Strona główna', exact: true }).click()
}

async function smoke() {
  const electron = await _electron.launch({ executablePath: resolve(process.argv[2]), timeout: 35000 })
  try {
    const page = await electron.firstWindow()
    const exceptions = []
    page.on('pageerror', error => exceptions.push(error.message))
    await page.getByRole('heading', { name: /Jedna kolejka/ }).waitFor({ timeout: 20000 })
    assert.equal(new URL(page.url()).hostname, 'io.github.snipergames.mixstream')
    const native = await page.evaluate(async () => ({
      nodeDisabled: typeof globalThis.require === 'undefined',
      settings: await window.mixstreamDesktop.config(),
    }))
    assert.ok(native.nodeDisabled)
    assert.equal(native.settings.crypto, true)
    await page.getByRole('button', { name: 'Stwórz playlistę', exact: true }).click()
    await page.getByRole('dialog').getByRole('textbox').first().fill('Test instalatora Windows')
    await page.getByRole('dialog').getByRole('button', { name: /Zapisz|Utwórz/ }).click()
    await page.getByRole('heading', { name: 'Test instalatora Windows' }).waitFor()
    await verifyGoogleSignIn(electron, page, native.settings.callbackUrl)
    await verifyWrappedAudio(page)
    await page.getByRole('button', { name: 'Ustawienia', exact: true }).click()
    await page.getByRole('heading', { name: 'Discord', exact: true }).waitFor()
    assert.equal(await page.getByRole('checkbox', { name: 'Udostępniaj aktywność słuchania' }).isChecked(), false)
    const tray = page.getByRole('checkbox', { name: 'Po zamknięciu okna przenieś MixStream do zasobnika' })
    await tray.click()
    await expect(tray).toBeChecked()
    await page.waitForFunction(async () => (await window.mixstreamDesktop.config()).settings.closeToTray)
    await electron.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
    assert.equal(await electron.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()), false)
    assert.deepEqual(exceptions, [])
    console.log('Installed Windows app, Google PKCE handoff and simulated session restore, Wrapped audio, local playlist, privacy default and tray verified')
  } finally { await electron.close() }
}
smoke().catch(error => { console.error(error); process.exitCode = 1 })
