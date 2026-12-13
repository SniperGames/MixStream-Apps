const { createServer } = require('node:http')

const callbackHost = '127.0.0.1:43877'
const callbackPath = '/auth/callback'
const callbackUrl = 'http://' + callbackHost + callbackPath

function authorize(url, { openExternal, showWindow, timeout = 180000 }) {
  return new Promise((resolve, reject) => {
    function finish(error, code) {
      clearTimeout(timer)
      server.close()
      server.closeAllConnections()
      if (error) reject(error)
      else resolve(code)
    }
    const server = createServer((request, response) => {
      const address = new URL(request.url, callbackUrl)
      if (request.method !== 'GET' || request.headers.host !== callbackHost ||
          address.origin !== new URL(callbackUrl).origin || address.pathname !== callbackPath) {
        response.writeHead(404).end()
        return
      }
      const code = address.searchParams.get('code')
      const success = code && /^[a-z0-9_-]{16,512}$/i.test(code)
      if (!success && !address.searchParams.has('error')) {
        response.writeHead(400).end()
        return
      }
      const message = success ? 'Wróć do okna MixStream. Możesz zamknąć tę kartę.' :
        'Logowanie nie powiodło się. Spróbuj ponownie w oknie MixStream.'
      response.writeHead(success ? 200 : 400, {
        'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'none'", 'Referrer-Policy': 'no-referrer', Connection: 'close',
      }).end('<!doctype html><meta charset="utf-8"><title>MixStream</title><p>' + message + '</p>', () => {
        showWindow()
        finish(success ? undefined : new Error('oauth_denied'), code)
      })
    })
    server.requestTimeout = 10000
    server.headersTimeout = 10000
    const timer = setTimeout(() => finish(new Error('oauth_timeout')), timeout)
    server.once('error', () => finish(new Error('oauth_listener')))
    server.listen(43877, '127.0.0.1', () => void openExternal(url).catch(() => finish(new Error('oauth_browser'))))
  })
}

module.exports = { authorize, callbackUrl }
