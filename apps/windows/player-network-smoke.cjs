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
      const filter = { urls: ['https://*.youtube.com/*', 'https://*.youtube-nocookie.com/*', 'https://*.ytimg.com/*', 'https://*.googlevideo.com/*'] }
      const resource = details => new URL(details.url).origin + new URL(details.url).pathname
      globalThis.playerRequests = []
      const upstream = sessionForPlayer.fetch.bind(sessionForPlayer)
      sessionForPlayer.fetch = async (request, init) => {
        const url = new URL(request.url)
        const origin = 'https://io.github.snipergames.mixstream'
        const headers = new Headers(request.headers)
        const playerOrigin = origin + '/'
        if ((request.initiatorOrigin === origin || request.referrer === playerOrigin) && request.method === 'GET' &&
            url.origin === 'https://www.youtube-nocookie.com' && /^\/embed\/[a-zA-Z0-9_-]{11}$/.test(url.pathname) &&
            url.searchParams.get('origin') === origin) headers.set('Referer', playerOrigin)
        if (/^https:\/\/(?:www\.)?youtube(?:-nocookie)?\.com\//.test(request.referrer) &&
            /(^|\.)(youtube(?:-nocookie)?\.com|googlevideo\.com)$/.test(url.hostname)) {
          headers.set('Referer', new URL(request.referrer).origin + '/')
        }
        const response = await upstream(request, { ...init, headers })
        if (/^\/youtubei\/v1\/(?:embedded_player|player)$/.test(url.pathname)) {
          try {
            const data = await response.clone().json()
            const playback = data.playabilityStatus ?? data.playerResponse?.playabilityStatus
            globalThis.playerRequests.push({ url: resource(request), requestMethod: request.method, status: response.status,
              playback: playback?.status, reason: playback?.reason?.slice(0, 250),
              error: data.error?.message?.slice(0, 250) })
          } catch { globalThis.playerRequests.push({ url: resource(request), status: response.status }) }
        }
        return response
      }
      sessionForPlayer.webRequest.onSendHeaders(filter, details => {
        if (!/iframe_api|widgetapi|\/embed\/|\/youtubei\/v1\/(?:embedded_)?player|videoplayback/i.test(resource(details))) return
        const referrer = Object.entries(details.requestHeaders).find(([name]) => name.toLowerCase() === 'referer')?.[1]
        globalThis.playerRequests.push({ url: resource(details), type: details.resourceType, referrer })
      })
      sessionForPlayer.webRequest.onCompleted(filter, details => {
        if (!/iframe_api|widgetapi|\/embed\/|\/youtubei\/v1\/(?:embedded_)?player|videoplayback/i.test(resource(details))) return
        globalThis.playerRequests.push({ url: resource(details), status: details.statusCode })
      })
    })
    await page.getByRole('heading', { name: /Jedna kolejka/ }).waitFor()
    await page.addInitScript(id => {
      if (location.origin !== 'https://io.github.snipergames.mixstream') return
      window.playerEvents = []
      window.addEventListener('message', event => {
        if (event.origin !== 'https://www.youtube-nocookie.com') return
        try {
          const message = JSON.parse(event.data)
          const status = message.info?.playerState
          if (message.event === 'onError' || message.event === 'onAutoplayBlocked' || message.event === 'onStateChange' || typeof status === 'number') {
            window.playerEvents.push({ event: message.event, info: typeof message.info === 'number' ? message.info : status })
          }
        } catch { /* Ignore unrelated messages. */ }
      })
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
      await page.locator(playerFrame).waitFor({ timeout: 18000 })
      const state = await page.evaluate(selector => new Promise(resolveCheck => {
        const frame = document.querySelector(selector)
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
      }), playerFrame)
      console.log('Official player message:', JSON.stringify(state))
      assert.equal(state, 'ready')
      const requests = await electron.evaluate(() => globalThis.playerRequests)
      assert.ok(requests.some(item => item.url === 'https://www.youtube-nocookie.com/embed/' + exampleVideo &&
        item.referrer === 'https://io.github.snipergames.mixstream/'), 'The official embed should receive the MixStream app Referer')
      await expect(page.getByText('Nie udało się połączyć z odtwarzaczem YouTube.', { exact: true })).toHaveCount(0)
      const controls = page.getByRole('contentinfo', { name: 'Sterowanie odtwarzaniem' })
      await controls.getByRole('button', { name: 'Odtwórz', exact: true }).click()
      const position = controls.getByRole('slider', { name: 'Pozycja odtwarzania' })
      await expect.poll(async () => Number(await position.inputValue()), { timeout: 8000 }).toBeGreaterThan(0.5).catch(async () => {
        const player = page.frameLocator(playerFrame)
        const text = await player.locator('body').innerText({ timeout: 5000 }).catch(() => '')
        console.log('Official player before direct click:', text.slice(0, 1300))
        const play = player.locator('.ytp-large-play-button')
        if (await play.isVisible()) await play.click({ timeout: 5000 })
        else await player.locator('.ytp-play-button').click({ timeout: 5000 })
        await expect.poll(async () => Number(await position.inputValue()), { timeout: 12000 }).toBeGreaterThan(0.5)
      })
      console.log('Official YouTube player reproduced media and advanced playback in the installed app')
    } finally {
      console.log('Player requests:', JSON.stringify(await electron.evaluate(() => globalThis.playerRequests)))
      console.log('Renderer errors:', JSON.stringify(issues.slice(0, 20)))
      const player = page.frameLocator(playerFrame)
      console.log('Official player view:', (await player.locator('body').innerText({ timeout: 4000 }).catch(() => '')).slice(0, 1700))
      console.log('Official player error:', await player.locator('.ytp-error').textContent({ timeout: 3000 }).catch(() => ''))
      console.log('Player events:', JSON.stringify(await page.evaluate(() => window.playerEvents?.slice(-25))))
      console.log('Provider status:', await page.locator('.now-card').innerText())
    }
  } finally { await electron.close() }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
