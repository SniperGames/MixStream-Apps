const assert = require('node:assert/strict')
const { _electron } = require('playwright')
const { expect } = require('@playwright/test')
const { createHash } = require('node:crypto')
const { resolve } = require('node:path')

async function verifyGoogleSignIn(electron, page, callbackUrl) {
  const accountId = '51000000-0000-4000-8000-000000000001'
  const code = '65000000-0000-4000-8000-000000000001'
  const api = 'https://cxcxzurtdyzefbqlijua.supabase.co'
  const authStorageKey = 'sb-cxcxzurtdyzefbqlijua-auth-token'
  let authorize
  let exchanged = false
  await page.route(api + '/**', async route => {
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' }
    const request = route.request()
    const url = new URL(request.url())
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    if (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'pkce') {
      const body = request.postDataJSON()
      assert.equal(body.auth_code, code)
      assert.equal(createHash('sha256').update(body.code_verifier).digest('base64url'), authorize.searchParams.get('code_challenge'))
      exchanged = true
      return route.fulfill({ headers, json: {
        access_token: 'fixture', refresh_token: 'fixture-refresh', token_type: 'bearer', expires_in: 3600,
        user: { id: accountId, email: 'test@example.invalid', aud: 'authenticated' },
      } })
    }
    if (url.pathname === '/rest/v1/music_state') {
      assert.equal(request.headers().authorization, 'Bearer fixture')
      return route.fulfill({ headers, json: [{ version: 1, state: { playlists: [
        { id: '55000000-0000-4000-8000-000000000001', name: 'Playlista z konta testowego', tracks: [] },
      ] } }] })
    }
    return route.abort()
  })
  // Capture the browser handoff while leaving the installed app's callback and storage intact.
  await electron.evaluate(({ shell }) => {
    shell.openExternal = async url => { globalThis.testAuthorizationUrl = url }
  })
  await page.getByRole('button', { name: 'Zaloguj przez Google', exact: true }).click()
  const captureUrl = () => electron.evaluate(() => globalThis.testAuthorizationUrl)
  await expect.poll(captureUrl, { timeout: 10000 }).toMatch(/^https:\/\//)
  authorize = new URL(await captureUrl())
  assert.equal(authorize.origin, api)
  assert.equal(authorize.pathname, '/auth/v1/authorize')
  assert.equal(authorize.searchParams.get('provider'), 'google')
  assert.equal(authorize.searchParams.get('redirect_to'), callbackUrl)
  assert.equal(authorize.searchParams.get('code_challenge_method'), 's256')
  assert.match(authorize.searchParams.get('code_challenge'), /^[a-z0-9_-]{43}$/i)

  const response = await fetch(callbackUrl + '?code=' + code)
  assert.equal(response.status, 200)
  await response.text()
  await expect(page.getByText('Zsynchronizowano', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Playlista z konta testowego', exact: true }).first()).toBeVisible()
  assert.ok(exchanged)
  const stored = await page.evaluate(key => window.mixstreamDesktop.storage.getItem(key), authStorageKey)
  assert.equal(JSON.parse(stored).user.id, accountId)
  assert.equal(await page.evaluate(key => window.mixstreamDesktop.storage.getItem(key + '-flows-code-verifier'), authStorageKey), null)
  await page.reload()
  await expect(page.getByText('Zsynchronizowano', { exact: true })).toBeVisible()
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
    console.log('Installed Windows app, Google PKCE handoff and simulated session restore, local playlist, privacy default and tray verified')
  } finally { await electron.close() }
}
smoke().catch(error => { console.error(error); process.exitCode = 1 })
