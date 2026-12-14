const { app, BrowserWindow, Tray, Menu, ipcMain, session, screen, shell, safeStorage } = require('electron')
const { readFileSync, writeFileSync, renameSync, unlinkSync } = require('node:fs')
const { join } = require('node:path')
const { authorize, callbackUrl } = require('./oauth.cjs')
const { DiscordPresence, activity } = require('./discord.cjs')
const { createUpdates } = require('./updates.cjs')

const appId = 'io.github.snipergames.mixstream'
const origin = 'https://' + appId
const supabase = 'https://cxcxzurtdyzefbqlijua.supabase.co'
const discordId = '1581654285823774760'
// Supabase keeps the verifier for each PKCE attempt and an index of pending attempts.
const authKey = /^sb-cxcxzurtdyzefbqlijua-auth-token(?:-user|-(?:flow-[a-zA-Z0-9_-]{8,64}-|flows-)?code-verifier)?$/
const providers = ['www.youtube.com', 'www.youtube-nocookie.com', 'w.soundcloud.com']
const externalSites = new Set(['www.youtube.com', 'youtube.com', 'youtu.be', 'soundcloud.com',
  'snipergames.github.io', 'github.com', 'developers.google.com', 'help.soundcloud.com'])
const defaults = Object.freeze({
  closeToTray: false, startOnLogin: false, autoDownload: false,
  discordEnabled: false, discordTitle: true, discordArtist: true, discordCover: true,
  discordSource: true, discordProgress: true, discordPlaylistName: false, discordPlaylistButton: true,
})
const contentTypes = { html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css',
  svg: 'image/svg+xml', png: 'image/png', mp3: 'audio/mpeg', webmanifest: 'application/manifest+json' }
const mediaCommands = { 'media-play-pause': 'toggle', 'media-nexttrack': 'next', 'media-previoustrack': 'previous',
  'media-stop': 'pause', 'media-play': 'play', 'media-pause': 'pause' }

let window, tray, preferences, updates, discord, authPending
let exit = false
let discordStatus = 'disabled'
let lastActivity
let lastPositionAt = 0

app.setName('MixStream')
app.setAppUserModelId(appId)
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', show)
  app.on('before-quit', () => { exit = true; discord?.stop() })
  app.on('window-all-closed', () => app.quit())
  void app.whenReady().then(start)
}

function pathFor(name) { return join(app.getPath('userData'), name) }
function loadJSON(name, fallback) {
  try { return JSON.parse(readFileSync(pathFor(name), 'utf8')) ?? fallback }
  catch { return fallback }
}
function atomicWrite(name, value) {
  const path = pathFor(name)
  writeFileSync(path + '.tmp', value, { mode: 0o600 })
  renameSync(path + '.tmp', path)
}
function updatePreferences(patch) {
  for (const key of Object.keys(defaults)) {
    if (typeof patch?.[key] === 'boolean') preferences[key] = patch[key]
  }
  if (typeof patch?.startOnLogin === 'boolean' && process.platform === 'win32' && app.isPackaged) {
    app.setLoginItemSettings({ openAtLogin: preferences.startOnLogin, args: ['--tray'] })
  }
  atomicWrite('desktop-settings.json', JSON.stringify(preferences))
}
function icon() {
  return app.isPackaged ? join(process.resourcesPath, 'mixstream.png') : join(app.getAppPath(), 'public', 'icon-192.png')
}
function show() {
  if (!window || window.isDestroyed()) return
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
}
function tell(channel, payload) {
  if (window && !window.isDestroyed()) window.webContents.send(channel, payload)
}

function openSite(value) {
  try {
    const link = new URL(value)
    if (link.protocol === 'https:' && !link.username && !link.password && externalSites.has(link.hostname)) {
      void shell.openExternal(link.href).catch(() => {})
    }
  } catch { /* An unsupported external URL stays closed. */ }
}

function installProtocol(profile) {
  const csp = [
    "default-src 'none'", "base-uri 'none'", "object-src 'none'", "frame-ancestors 'none'",
    "script-src 'self' https://www.youtube.com https://s.ytimg.com https://w.soundcloud.com",
    "style-src 'self' 'unsafe-inline'", "img-src 'self' https: data: blob:", "font-src 'self'",
    "media-src 'self'",
    "connect-src 'self' " + supabase + " https://www.youtube.com https://soundcloud.com",
    'frame-src ' + providers.map(host => 'https://' + host).join(' '),
  ].join('; ')
  profile.protocol.handle('https', request => {
    const url = new URL(request.url)
    if (url.origin !== origin) {
      const viaNetwork = { bypassCustomProtocolHandlers: true }
      const fromApp = request.initiatorOrigin === origin || request.referrer === origin + '/'
      if (fromApp && request.method === 'GET' && url.origin === 'https://www.youtube-nocookie.com' &&
          /^\/embed\/[a-zA-Z0-9_-]{11}$/.test(url.pathname) && url.searchParams.get('origin') === origin) {
        // The native fetch loses Chromium's Referer for this navigation.
        const headers = new Headers(request.headers)
        headers.set('Referer', origin + '/')
        return profile.fetch(request, { ...viaNetwork, headers })
      }
      return profile.fetch(request, viaNetwork)
    }
    const path = url.pathname === '/' ? '/index.html' : url.pathname
    if (request.method !== 'GET' || !/^\/(?:assets\/)?[a-z0-9._-]+$/i.test(path)) return new Response(null, { status: 404 })
    const type = contentTypes[path.split('.').at(-1)]
    if (!type) return new Response(null, { status: 404 })
    try {
      return new Response(readFileSync(join(app.getAppPath(), 'dist', path.slice(1))), {
        headers: {
          'Content-Type': type, 'Content-Security-Policy': csp,
          'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin',
          'Cache-Control': 'no-store',
        },
      })
    } catch { return new Response(null, { status: 404 }) }
  })
  profile.setPermissionRequestHandler((contents, permission, callback, details) => {
    const from = details.requestingUrl
    const host = from?.startsWith('https://') ? new URL(from).hostname : ''
    callback(contents === window?.webContents && ['fullscreen', 'pictureInPicture'].includes(permission) &&
      providers.includes(host))
  })
  profile.setPermissionCheckHandler((_contents, permission, requestingOrigin) => {
    return ['fullscreen', 'pictureInPicture'].includes(permission) &&
      providers.some(host => requestingOrigin === 'https://' + host)
  })
}

function register(channel, handler) {
  ipcMain.handle('desktop:' + channel, (event, ...args) => {
    if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame ||
        new URL(event.senderFrame.url).origin !== origin) throw new Error('desktop_origin')
    return handler(...args)
  })
}
function storagePath(key) {
  if (typeof key !== 'string' || !authKey.test(key)) throw new Error('desktop_storage_key')
  return key + '.bin'
}
function configureIPC() {
  register('config', () => ({ settings: preferences, discord: discordStatus, update: updates.state(),
    crypto: safeStorage.isEncryptionAvailable() && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text'),
    callbackUrl }))
  register('settings', patch => {
    updatePreferences(patch)
    if (patch?.autoDownload) void updates.perform('auto')
    updateActivity(lastActivity, true)
    return preferences
  })
  register('session:get', key => {
    const name = storagePath(key)
    try { return safeStorage.decryptString(readFileSync(pathFor(name))) }
    catch (error) { if (error.code === 'ENOENT') return null; throw new Error('desktop_storage_read') }
  })
  register('session:set', (key, value) => {
    if (typeof value !== 'string' || value.length > 96000 || !safeStorage.isEncryptionAvailable() ||
        (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')) {
      throw new Error('desktop_storage_write')
    }
    atomicWrite(storagePath(key), safeStorage.encryptString(value))
  })
  register('session:remove', key => {
    try { unlinkSync(pathFor(storagePath(key))) } catch (error) { if (error.code !== 'ENOENT') throw error }
  })
  register('sign-in', async url => {
    if (authPending || !safeStorage.isEncryptionAvailable()) throw new Error('oauth_not_ready')
    const link = new URL(url)
    if (link.origin !== supabase || link.pathname !== '/auth/v1/authorize' ||
        link.searchParams.get('provider') !== 'google' || link.searchParams.get('redirect_to') !== callbackUrl ||
        link.searchParams.get('code_challenge_method')?.toLowerCase() !== 's256' ||
        !/^[a-z0-9_-]{43,128}$/i.test(link.searchParams.get('code_challenge') ?? '')) throw new Error('oauth_url')
    authPending = true
    try { return await authorize(link.href, { openExternal: shell.openExternal, showWindow: show }) }
    finally { authPending = false }
  })
  register('edge', async (name, body, token) => {
    const apiKey = playbackConfig.publishableKey
    if (name !== 'music' && name !== 'delete-account') throw new Error('desktop_edge_name')
    if (!token && !(name === 'music' && body?.action === 'publicPlaylistVideos')) throw new Error('desktop_edge_auth')
    const data = JSON.stringify(body)
    if (!apiKey || !data || data.length > 20000 || (token && !/^[a-z0-9_.-]{10,15000}$/i.test(token))) throw new Error('desktop_edge_request')
    const response = await fetch(supabase + '/functions/v1/' + name, {
      method: 'POST', redirect: 'error', body: data, signal: AbortSignal.timeout(25000),
      headers: { 'Content-Type': 'application/json', apikey: apiKey, ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    })
    return { ok: response.ok, data: await response.json().catch(() => ({})) }
  })
  register('activity', value => updateActivity(value))
  register('discord-reconnect', () => discord.reconnect())
  register('update', action => updates.perform(action))
}

function updateActivity(value, settingsChanged = false) {
  const timestamp = Date.now()
  if (!settingsChanged && value && lastActivity && lastActivity.key === value.key && value.playing === lastActivity.playing &&
      value.playlist?.id === lastActivity.playlist?.id && value.playlist?.name === lastActivity.playlist?.name &&
      value.title === lastActivity.title && value.artist === lastActivity.artist && value.cover === lastActivity.cover &&
      value.duration === lastActivity.duration) {
    const expected = lastActivity.offset + (lastActivity.playing ? (timestamp - lastPositionAt) / 1000 : 0)
    if (Math.abs(value.offset - expected) < 2.5) return
  }
  const removePlaylist = lastActivity?.playlist && !value?.playlist
  lastActivity = value ?? null
  lastPositionAt = timestamp
  const presence = activity(lastActivity, preferences, timestamp)
  if (removePlaylist) discord.lastSend = 0
  discord.update(preferences.discordEnabled, presence)
}

let playbackConfig
function start() {
  playbackConfig = JSON.parse(readFileSync(join(app.getAppPath(), 'dist', 'desktop-config.json'), 'utf8'))
  preferences = { ...defaults }
  updatePreferences(loadJSON('desktop-settings.json', {}))
  discord = new DiscordPresence(discordId, status => { discordStatus = status; tell('desktop:discord', status) })
  updates = createUpdates({ app, appConfig: playbackConfig, onState: state => tell('desktop:update-state', state),
    autoDownload: () => preferences.autoDownload, onInstall: () => { exit = true } })
  const profile = session.fromPartition('persist:mixstream')
  installProtocol(profile)
  const saved = loadJSON('window.json', {})
  const onScreen = Number.isInteger(saved.x) && Number.isInteger(saved.y) && screen.getAllDisplays().some(({ workArea }) =>
    saved.x >= workArea.x && saved.x < workArea.x + workArea.width - 80 &&
    saved.y >= workArea.y && saved.y < workArea.y + workArea.height - 60)
  window = new BrowserWindow({
    title: 'MixStream', width: Math.max(760, Math.min(2560, Number(saved.width) || 1280)),
    height: Math.max(540, Math.min(1440, Number(saved.height) || 800)),
    ...(onScreen ? { x: saved.x, y: saved.y } : {}), minWidth: 760, minHeight: 540,
    show: false, backgroundColor: '#13121a', icon: icon(), autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'), session: profile, sandbox: true, contextIsolation: true,
      nodeIntegration: false, webviewTag: false,
    },
  })
  Menu.setApplicationMenu(null)
  window.webContents.setWindowOpenHandler(({ url }) => { openSite(url); return { action: 'deny' } })
  window.webContents.on('will-navigate', event => { event.preventDefault(); openSite(event.url) })
  window.webContents.on('will-redirect', event => {
    if (event.isMainFrame && new URL(event.url).origin !== origin) event.preventDefault()
  })
  window.webContents.on('will-attach-webview', event => event.preventDefault())
  window.webContents.on('render-process-gone', () => updateActivity(null))
  window.on('app-command', (_event, key) => {
    const command = mediaCommands[key]
    if (command) tell('desktop:media', command)
  })
  let saveBounds
  const save = () => {
    clearTimeout(saveBounds)
    saveBounds = setTimeout(() => atomicWrite('window.json', JSON.stringify({
      ...window.getNormalBounds(), maximized: window.isMaximized(),
    })), 250).unref()
  }
  for (const event of ['resize', 'move', 'maximize', 'unmaximize']) window.on(event, save)
  const quit = () => {
    if (updates.state().status === 'scheduled') void updates.perform('install-on-exit')
    else { exit = true; app.quit() }
  }
  window.on('close', event => {
    if (exit) return
    event.preventDefault()
    if (preferences.closeToTray && tray) window.hide()
    else quit()
  })
  window.on('closed', () => { clearTimeout(saveBounds); window = undefined })
  try {
    tray = new Tray(icon())
    tray.setToolTip('MixStream')
    tray.on('double-click', show)
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Otwórz MixStream', click: show },
      { label: 'Odtwórz lub wstrzymaj', click: () => tell('desktop:media', 'toggle') },
      { label: 'Poprzedni utwór', click: () => tell('desktop:media', 'previous') },
      { label: 'Następny utwór', click: () => tell('desktop:media', 'next') },
      { type: 'separator' }, { label: 'Zamknij MixStream', click: quit },
    ]))
  } catch { /* The Linux test environment may have no desktop tray. */ }
  configureIPC()
  window.once('ready-to-show', () => {
    if (saved.maximized) window.maximize()
    if (!process.argv.includes('--tray') || !tray) window.show()
  })
  void window.loadURL(origin + '/')
  updateActivity(null)
}
