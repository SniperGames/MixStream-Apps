const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { _electron } = require('playwright')
const { expect } = require('@playwright/test')
const { mkdtemp } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')

const exampleVideo = 'M7lc1UVf-VE'
const isProvider = url => /^https:\/\/(?:[^/]+\.)?(?:youtube(?:-nocookie)?\.com|ytimg\.com)\//i.test(url)
const route = url => new URL(url).origin + new URL(url).pathname

async function checkPlayback(executable) {
  const profile = await mkdtemp(join(tmpdir(), 'mixstream-youtube-'))
  const electron = await _electron.launch({
    executablePath: resolve(executable), args: ['--user-data-dir=' + profile], timeout: 35000,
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
    await page.addInitScript(id => {
      if (location.origin !== 'https://io.github.snipergames.mixstream') return
      localStorage.setItem('mixstream.v1.guest', JSON.stringify({ state: {
        session: { current: { id: '44000000-0000-4000-8000-000000000001',
          song: { source: 'youtube', id, url: 'https://www.youtube.com/watch?v=' + id } } },
      } }))
      localStorage.setItem('mixstream.track-details.v1.guest', JSON.stringify({
        ['youtube:' + id]: { savedAt: Date.now(), value: { title: 'YouTube demo', artist: 'Google', duration: 100, status: 'ok' } },
      }))
    }, exampleVideo)
    await page.reload()
    await expect(page.locator('.now-card')).toContainText('YouTube demo')
    try {
      await page.locator('.source-frame.youtube > iframe').waitFor({ timeout: 18000 })
      const state = await page.evaluate(() => new Promise(resolveCheck => {
        const frame = document.querySelector('.source-frame.youtube > iframe')
        const timer = setTimeout(() => finish('timeout'), 12000)
        function finish(value) {
          window.removeEventListener('message', receive)
          clearInterval(probe)
          clearTimeout(timer)
          resolveCheck(value)
        }
        function receive(event) {
          if (event.source !== frame?.contentWindow || event.origin !== new URL(frame.src).origin) return
          try {
            const payload = JSON.parse(event.data)
            if (payload.event === 'onError') finish({ error: payload.info })
            else if (payload.event === 'onReady' || payload.event === 'initialDelivery' || payload.event === 'infoDelivery') finish('ready')
          } catch { /* Other frame messages use a different format. */ }
        }
        function subscribe() {
          frame?.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: frame.id, channel: 'widget' }), new URL(frame.src).origin)
        }
        window.addEventListener('message', receive)
        const probe = setInterval(subscribe, 250)
        subscribe()
      }))
      console.log('Official player message:', JSON.stringify(state))
      assert.equal(state, 'ready')
      const requests = await electron.evaluate(() => globalThis.playerRequests)
      assert.ok(requests.some(item => item.url === 'https://www.youtube-nocookie.com/embed/' + exampleVideo &&
        item.referrer === 'https://io.github.snipergames.mixstream/'), 'The official embed should receive the MixStream app Referer')
      await expect(page.getByText('Nie udało się połączyć z odtwarzaczem YouTube.', { exact: true })).toHaveCount(0)
      const controls = page.getByRole('contentinfo', { name: 'Sterowanie odtwarzaniem' })
      await controls.getByRole('button', { name: 'Odtwórz', exact: true }).click()
      const position = controls.getByRole('slider', { name: 'Pozycja odtwarzania' })
      try {
        await expect.poll(async () => Number(await position.inputValue()), { timeout: 20000 }).toBeGreaterThan(0.5)
        console.log('Official YouTube player reproduced media and advanced playback in the installed app')
        return 'playing'
      } catch (error) {
        const recovery = page.locator('.now-card').getByRole('button', { name: 'Wznów odtwarzanie', exact: true })
        if (!(await recovery.isVisible()) || Number(await position.inputValue()) !== 0) throw error
        return 'provider-recovery'
      }
    } finally {
      console.log('Player requests:', JSON.stringify(await electron.evaluate(() => globalThis.playerRequests)))
      console.log('Renderer errors:', JSON.stringify(issues.slice(0, 20)))
      console.log('Provider status:', await page.locator('.now-card').innerText())
    }
  } finally { await electron.close() }
}
async function run() {
  const candidate = await checkPlayback(process.argv[2])
  if (candidate === 'playing') return
  const [baselineInstaller, baselineDir] = process.argv.slice(3)
  assert.ok(baselineInstaller && baselineDir, 'Live playback did not start and no published baseline was supplied')
  execFileSync(resolve(baselineInstaller), ['/S', '/D=' + resolve(baselineDir)], { timeout: 120000, stdio: 'inherit' })
  assert.equal(await checkPlayback(join(baselineDir, 'MixStream.exe')), candidate,
    'The published app plays in this environment while the candidate requires recovery')
  console.log('::warning::Live YouTube media could not be verified. Both installed versions loaded the official player, sent the application Referer, and showed the same playback recovery state.')
}
run().catch(error => { console.error(error); process.exitCode = 1 })
