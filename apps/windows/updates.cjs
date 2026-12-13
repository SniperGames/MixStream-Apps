const { spawn } = require('node:child_process')
const { createHash, createPublicKey, verify } = require('node:crypto')
const { createReadStream } = require('node:fs')
const { basename } = require('node:path')
const { NsisUpdater } = require('electron-updater')
const { load } = require('js-yaml')

const releaseFeed = 'https://github.com/SniperGames/MixStream-Apps/releases/latest/download'
const interval = 6 * 60 * 60 * 1000
const versionPattern = /^\d+\.\d+\.\d+$/
const sha512Pattern = /^[A-Za-z0-9+/]{86}==$/

function verifyManifest(manifest, signature, key) {
  if (manifest.length > 20000 || signature.length !== 64 || !verify(null, manifest, key, signature)) {
    throw new Error('update_signature')
  }
  const info = load(manifest.toString('utf8'))
  if (!versionPattern.test(info?.version) || !Array.isArray(info.files) || info.files.length !== 1) {
    throw new Error('update_manifest')
  }
  const [file] = info.files
  const name = 'MixStream-Windows-Setup-' + info.version + '.exe'
  if (file.url !== name || !sha512Pattern.test(file.sha512) || info.path !== name || info.sha512 !== file.sha512) {
    throw new Error('update_manifest_file')
  }
  return { version: info.version, name, sha512: file.sha512,
    notes: typeof info.releaseNotes === 'string' ? info.releaseNotes.slice(0, 5000) : '' }
}

async function hashFile(path) {
  const hash = createHash('sha512')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('base64')
}

function matchesProvider(received, signed) {
  return received?.version === signed.version && received.files?.length === 1 &&
    received.files[0].url === signed.name && received.files[0].sha512 === signed.sha512
}

function createUpdates({ app, appConfig, onState, autoDownload, onInstall }) {
  const feed = /^http:\/\/127\.0\.0\.1:\d{4,5}$/.test(appConfig.testFeed ?? '') ? appConfig.testFeed : releaseFeed
  const key = appConfig.updatePublicKey ? createPublicKey(appConfig.updatePublicKey) : undefined
  const supported = app.isPackaged && process.platform === 'win32' && key?.asymmetricKeyType === 'ed25519'
  const state = { current: app.getVersion(), status: supported ? 'idle' : 'disabled' }
  const updater = supported ? new NsisUpdater({ provider: 'generic', url: feed }) : undefined
  let trusted, downloaded, running
  const emit = patch => { Object.assign(state, patch); onState({ ...state }) }
  if (updater) {
    updater.logger = null
    updater.autoDownload = false
    updater.autoInstallOnAppQuit = false
    updater.disableDifferentialDownload = true
    updater.allowDowngrade = false
    updater.on('download-progress', progress => emit({ progress: Math.round(progress.percent) }))
    updater.on('update-downloaded', event => { downloaded = event.downloadedFile })
    updater.on('error', () => { if (!running) emit({ status: 'error' }) })
    setTimeout(() => {
      if (state.status === 'idle') void perform('check')
    }, 10000).unref()
    setInterval(() => {
      if (!['downloaded', 'scheduled', 'available'].includes(state.status)) void perform('check')
    }, interval).unref()
  }

  async function check() {
    if (['scheduled', 'downloaded'].includes(state.status)) return
    trusted = undefined
    emit({ status: 'checking', checkedAt: Date.now(), progress: undefined, latest: undefined, notes: undefined })
    const responses = await Promise.all(['latest.yml', 'latest.yml.sig'].map(name =>
      fetch(feed + '/' + name, { signal: AbortSignal.timeout(20000), cache: 'no-store' })))
    if (responses.some(response => !response.ok)) throw new Error('update_feed')
    trusted = verifyManifest(
      Buffer.from(await responses[0].arrayBuffer()), Buffer.from(await responses[1].arrayBuffer()), key)
    const result = await updater.checkForUpdates()
    if (!matchesProvider(result?.updateInfo, trusted)) {
      trusted = undefined
      throw new Error('update_provider')
    }
    emit({ status: result.isUpdateAvailable ? 'available' : 'current', latest: trusted.version, notes: trusted.notes })
    if (result.isUpdateAvailable && autoDownload()) await download()
  }

  async function download() {
    if (state.status !== 'available' || !trusted) return
    downloaded = undefined
    emit({ status: 'downloading', progress: 0 })
    await updater.downloadUpdate()
    if (!downloaded || await hashFile(downloaded) !== trusted.sha512) throw new Error('update_hash')
    emit({ status: 'downloaded', progress: 100 })
  }

  async function install(restart) {
    if (!['downloaded', 'scheduled'].includes(state.status) || !trusted || !downloaded) return
    if (!basename(downloaded).endsWith('.exe') || await hashFile(downloaded) !== trusted.sha512) throw new Error('update_hash')
    emit({ status: 'installing' })
    const args = ['--updated', '/S']
    if (restart) args.push('--force-run')
    const process = spawn(downloaded, args, { stdio: 'ignore', detached: true, windowsHide: true })
    await new Promise((resolve, reject) => {
      process.once('spawn', resolve)
      process.once('error', reject)
    })
    process.unref()
    onInstall()
    app.quit()
  }

  async function perform(action) {
    if (!updater || running) return { ...state }
    running = true
    try {
      if (action === 'check') await check()
      if (action === 'download' || action === 'auto') await download()
      if (action === 'install') await install(true)
      if (action === 'install-on-exit' && state.status === 'scheduled') await install(false)
      if (action === 'schedule' && state.status === 'downloaded') emit({ status: 'scheduled' })
      if (action === 'later' && state.status === 'scheduled') emit({ status: 'downloaded' })
    } catch (error) {
      if (appConfig.testFeed) console.error('Windows update step failed', action, error?.code ?? error?.message)
      emit({ status: 'error', progress: undefined })
    }
    finally { running = false }
    return { ...state }
  }

  return { state: () => ({ ...state }), perform }
}

module.exports = { createUpdates, matchesProvider, verifyManifest }
