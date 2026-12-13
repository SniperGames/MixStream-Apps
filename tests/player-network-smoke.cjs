const assert = require('node:assert/strict')
const { _electron } = require('playwright')
const { expect } = require('@playwright/test')
const { mkdtemp } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')

const exampleVideo = 'M7lc1UVf-VE'
const playerFrame = 'iframe[src^="https://www.youtube-nocookie.com/embed/"]'
const isProvider = url => /^https:\/\/(?:[^/]+\.)?(?:youtube(?:-nocookie)?\.com|ytimg\.com)\//i.test(url)
const route = url => new URL(url).origin + new URL(url).pathname

async function run() {
  const profile = await mkdtemp(join(tmpdir(), 'mixstream-youtube-'))
  const electron = await _electron.launch({
    executablePath: resolve(process.argv[2]), args: ['--user-data-dir=' + profile], timeout: 35000,
  })
  try {
    const page = await electron.firstWindow()
    const issues = []
    page.on('console', message => {
      if (message.type() === 'error') issues.push(message.text().slice(0, 500))
    })
    page.on('requestfailed', request => {
      if (isProvider(request.url())) issues.push(route(request.url()) + ' ' + request.failure()?.errorText)
    })
    await electron.evaluate(({ session }) => {
      const sessionForPlayer = session.fromPartition('persist:mixstream')
      const filter = { urls: ['https://*.youtube.com/*', 'https://*.youtube-nocookie.com/*', 'https://*.ytimg.com/*'] }
      const resource = details => new URL(details.url).origin + new URL(details.url).pathname
      globalThis.playerRequests = []
      sessionForPlayer.webRequest.onSendHeaders(filter, details => {
        if (!/iframe_api|widgetapi|\/embed\//i.test(resource(details))) return
        const referrer = Object.entries(details.requestHeaders).find(([name]) => name.toLowerCase() === 'referer')?.[1]
        globalThis.playerRequests.push({ url: resource(details), type: details.resourceType, referrer })
      })
      sessionForPlayer.webRequest.onCompleted(filter, details => {
        if (!/iframe_api|widgetapi|\/embed\//i.test(resource(details))) return
        globalThis.playerRequests.push({ url: resource(details), status: details.statusCode })
      })
    })
    await page.getByRole('heading', { name: /Jedna kolejka/ }).waitFor()
    await page.addInitScript(({ id, selector }) => {
      if (location.origin !== 'https://io.github.snipergames.mixstream') return
      window.addEventListener('message', event => {
        if (event.origin !== 'https://www.youtube-nocookie.com' ||
            event.source !== document.querySelector(selector)?.contentWindow) return
        try {
          const message = JSON.parse(event.data)
          if (message.event === 'onReady' || message.event === 'initialDelivery') window.youtubePlayerReady = true
        } catch { /* The provider sends other message types as well. */ }
      })
      localStorage.setItem('mixstream.v1.guest', JSON.stringify({ state: {
        session: { current: { id: '44000000-0000-4000-8000-000000000001',
          song: { source: 'youtube', id, url: 'https://www.youtube.com/watch?v=' + id } } },
      } }))
      localStorage.setItem('mixstream.track-details.v1.guest', JSON.stringify({
        ['youtube:' + id]: { savedAt: Date.now(), value: { title: 'YouTube demo', artist: 'Google', duration: 100, status: 'ok' } },
      }))
    }, { id: exampleVideo, selector: playerFrame })
    await page.reload()
    await expect(page.locator('.now-card')).toContainText('YouTube demo')
    try {
      await page.locator(playerFrame).waitFor({ timeout: 18000 })
      await page.waitForFunction(() => window.youtubePlayerReady === true, null, { timeout: 12000 })
      const requests = await electron.evaluate(() => globalThis.playerRequests)
      assert.ok(requests.some(item => item.url === 'https://www.youtube-nocookie.com/embed/' + exampleVideo &&
        item.referrer === 'https://io.github.snipergames.mixstream/'), 'The official embed should receive the MixStream app Referer')
      await expect(page.getByText('Nie udało się połączyć z odtwarzaczem YouTube.', { exact: true })).toHaveCount(0)
      console.log('The official YouTube player connected using the installed MixStream app identity')
    } finally {
      console.log('Player requests:', JSON.stringify(await electron.evaluate(() => globalThis.playerRequests)))
      console.log('Renderer errors:', JSON.stringify(issues.slice(0, 20)))
      console.log('Provider status:', await page.locator('.now-card').innerText())
    }
  } finally { await electron.close() }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
