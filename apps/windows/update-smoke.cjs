const assert = require('node:assert/strict')
const { createReadStream, statSync } = require('node:fs')
const { createServer } = require('node:http')
const { join, resolve } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { execFileSync } = require('node:child_process')
const { _electron } = require('playwright')

const installerDir = resolve(process.argv[2])
const installed = resolve(process.argv[3])
const name = 'MixStream-Windows-Setup-1.0.1.exe'
const feedPort = 48901

async function run() {
  const fullInstaller = join(installerDir, name)
  assert.ok(statSync(fullInstaller).size > 50 * 1024 * 1024)
  const server = createServer((request, response) => {
    const file = request.url?.slice(1)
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
  let electron
  try {
    electron = await _electron.launch({ executablePath: installed })
    const page = await electron.firstWindow()
    await page.getByRole('heading', { name: /Jedna kolejka/ }).waitFor()
    const previous = await page.evaluate(() => window.mixstreamDesktop.config())
    assert.equal(previous.update.current, '1.0.0')
    await page.getByRole('button', { name: 'Stwórz playlistę', exact: true }).click()
    await page.getByRole('dialog').getByRole('textbox').first().fill('Próba aktualizacji')
    await page.getByRole('dialog').getByRole('button', { name: 'Zapisz', exact: true }).click()
    await page.getByRole('heading', { name: 'Próba aktualizacji' }).waitFor()
    await page.evaluate(() => window.mixstreamDesktop.settings({ closeToTray: true }))
    await page.evaluate(() => window.mixstreamDesktop.update('check'))
    await page.waitForFunction(async () => (await window.mixstreamDesktop.config()).update.status === 'available',
      null, { timeout: 30000 })
    await page.evaluate(() => window.mixstreamDesktop.update('download'))
    await page.waitForFunction(async () => (await window.mixstreamDesktop.config()).update.status === 'downloaded',
      null, { timeout: 90000 })
    const closed = electron.waitForEvent('close', { timeout: 30000 })
    await page.evaluate(() => { void window.mixstreamDesktop.update('install').catch(() => {}) })
    await closed
    electron = undefined
    const readVersion = () => execFileSync('powershell.exe', ['-NoProfile', '-Command',
      '(Get-Item -LiteralPath $env:MIXSTREAM_TEST_EXE).VersionInfo.ProductVersion'], {
      env: { ...process.env, MIXSTREAM_TEST_EXE: installed }, encoding: 'utf8',
    }).trim()
    const deadline = Date.now() + 120000
    let version = ''
    while (Date.now() < deadline) {
      try { version = readVersion() } catch { /* Installer may be replacing the file. */ }
      if (/^1\.0\.1(?:\.0)?$/.test(version)) break
      await delay(1500)
    }
    assert.match(version, /^1\.0\.1(?:\.0)?$/)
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
    assert.equal(next.update.current, '1.0.1')
    assert.equal(next.settings.closeToTray, true)
    await upgraded.getByRole('button', { name: 'Próba aktualizacji', exact: true }).first().waitFor()
    console.log('Verified signed NSIS update 1.0.0 → 1.0.1 and persistence of a local playlist and settings')
  } finally {
    await electron?.close()
    server.closeAllConnections()
    server.close()
  }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
