const assert = require('node:assert/strict')
const { _electron } = require('playwright')
const { expect } = require('@playwright/test')
const { resolve } = require('node:path')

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
    console.log('Installed Windows app, local playlist, encrypted storage, privacy default and tray verified')
  } finally { await electron.close() }
}
smoke().catch(error => { console.error(error); process.exitCode = 1 })
