const assert = require('node:assert/strict')
const { createReadStream, statSync } = require('node:fs')
const { createServer } = require('node:http')
const { join, resolve } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { execFileSync, spawn } = require('node:child_process')
const { _electron, chromium } = require('playwright')

const published = process.argv[2] === '--published'
const installed = resolve(process.argv[3])
const expectedVersion = process.argv[4] ?? '1.0.1'
assert.match(expectedVersion, /^\d+\.\d+\.\d+$/)
const name = 'MixStream-Windows-Setup-' + expectedVersion + '.exe'
const feedPort = 48901

async function controlWindow(child) {
  const endpoint = await new Promise((resolveEndpoint, rejectEndpoint) => {
    const timeout = setTimeout(() => rejectEndpoint(new Error('No Chromium DevTools endpoint')), 25000)
    let buffer = ''
    child.stderr.on('data', chunk => {
      buffer = (buffer + chunk.toString()).slice(-8192)
      const match = buffer.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[a-f0-9-]+)/)
      if (match) { clearTimeout(timeout); resolveEndpoint(match[1]) }
    })
    child.once('error', error => { clearTimeout(timeout); rejectEndpoint(error) })
    child.once('exit', code => { clearTimeout(timeout); rejectEndpoint(new Error('App exited during launch: ' + code)) })
  })
  return chromium.connectOverCDP(endpoint)
}

async function startTestFeed(installerDir) {
  const fullInstaller = join(installerDir, name)
  assert.ok(statSync(fullInstaller).size > 50 * 1024 * 1024)
  const server = createServer((request, response) => {
    const file = new URL(request.url, 'http://127.0.0.1').pathname.slice(1)
    if (!['latest.yml', 'latest.yml.sig', name].includes(file)) {
      response.writeHead(404).end()
      return
    }
    const path = join(installerDir, file)
    response.writeHead(200, {
      'Content-Length': statSync(path).size,
      'Content-Type': 'application/octet-stream',
    })
    createReadStream(path).pipe(response)
  })
  await new Promise((resolveListen, rejectListen) => server.once('error', rejectListen).listen(feedPort, '127.0.0.1', resolveListen))
  return server
}

async function run() {
  const server = published ? undefined : await startTestFeed(resolve(process.argv[2]))
  let electron, browser, child, appOutput = ''
  try {
    child = spawn(installed, ['--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1'], {
      stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true,
    })
    child.stderr.on('data', chunk => { appOutput = (appOutput + chunk.toString()).slice(-8000) })
    const exited = new Promise(resolveExit => child.once('exit', resolveExit))
    browser = await controlWindow(child)
    const context = browser.contexts()[0]
    const page = context.pages()[0] ?? await context.waitForEvent('page', { timeout: 20000 })
    await page.getByRole('heading', { name: /Jedna kolejka/ }).waitFor()
    const previous = await page.evaluate(() => window.mixstreamDesktop.config())
    assert.equal(previous.update.current, '1.0.0')
    await page.getByRole('button', { name: 'Stwórz playlistę', exact: true }).click()
    await page.getByRole('dialog').getByRole('textbox').first().fill('Próba aktualizacji')
    await page.getByRole('dialog').getByRole('button', { name: 'Zapisz', exact: true }).click()
    await page.getByRole('heading', { name: 'Próba aktualizacji' }).waitFor()
    await page.evaluate(() => window.mixstreamDesktop.settings({ closeToTray: true }))
    await page.getByRole('button', { name: 'Ustawienia', exact: true }).click()
    await page.getByRole('button', { name: 'Sprawdź aktualizacje', exact: true }).click()
    await page.waitForFunction(async expected => {
      const { update } = await window.mixstreamDesktop.config()
      return update.status === 'available' && update.latest === expected
    }, expectedVersion, { timeout: 30000 })
    await page.evaluate(() => window.mixstreamDesktop.update('download'))
    await page.waitForFunction(async () => (await window.mixstreamDesktop.config()).update.status === 'downloaded',
      null, { timeout: 90000 })
    const installation = await page.evaluate(() => window.mixstreamDesktop.update('install'))
      .catch(() => undefined)
    if (installation) assert.equal(installation.status, 'installing', appOutput)
    const exitCode = await Promise.race([exited, delay(35000, undefined, { ref: false })])
    assert.equal(exitCode, 0, appOutput || 'Updater should close the installed application')
    await browser.close().catch(() => {})
    browser = undefined
    const readVersion = () => execFileSync('powershell.exe', ['-NoProfile', '-Command',
      '(Get-Item -LiteralPath $env:MIXSTREAM_TEST_EXE).VersionInfo.ProductVersion'], {
      env: { ...process.env, MIXSTREAM_TEST_EXE: installed }, encoding: 'utf8',
    }).trim()
    const deadline = Date.now() + 120000
    let version = ''
    while (Date.now() < deadline) {
      try { version = readVersion() } catch { /* Installer may be replacing the file. */ }
      if (version === expectedVersion || version === expectedVersion + '.0') break
      await delay(1500)
    }
    assert.ok(version === expectedVersion || version === expectedVersion + '.0', 'Installed version: ' + version)
    await delay(7000)
    // The test runner owns both installed copies. Stop the automatic relaunch before attaching Playwright.
    execFileSync('powershell.exe', ['-NoProfile', '-Command',
      'Get-Process MixStream -ErrorAction SilentlyContinue | Where-Object Path -eq $env:MIXSTREAM_TEST_EXE | Stop-Process -Force'], {
      env: { ...process.env, MIXSTREAM_TEST_EXE: installed },
    })
    electron = await _electron.launch({ executablePath: installed })
    const upgraded = await electron.firstWindow()
    await upgraded.getByRole('heading', { name: /Jedna kolejka/ }).waitFor()
    const next = await upgraded.evaluate(() => window.mixstreamDesktop.config())
    assert.equal(next.update.current, expectedVersion)
    assert.equal(next.settings.closeToTray, true)
    await upgraded.getByRole('button', { name: 'Próba aktualizacji', exact: true }).first().waitFor()
    if (published) {
      const result = await upgraded.evaluate(() => window.mixstreamDesktop.update('check'))
      assert.equal(result.status, 'current')
      assert.equal(result.latest, expectedVersion)
    }
    console.log('Verified signed Windows update 1.0.0 → ' + expectedVersion +
      (published ? ' via GitHub Releases' : ' via the local test feed') + ', preserving the local playlist and settings')
  } finally {
    await electron?.close()
    await browser?.close()
    if (child?.exitCode === null) child.kill()
    server?.closeAllConnections()
    server?.close()
  }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
