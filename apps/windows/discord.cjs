const { createConnection } = require('node:net')
const { randomUUID } = require('node:crypto')

const site = 'https://snipergames.github.io/MixStream/'
const publicId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const tracksHosts = /(^|\.)(ytimg\.com|sndcdn\.com)$/
const trimmed = value => typeof value === 'string' ? [...value.trim()].slice(0, 100).join('') : ''
const logo = site + 'icon-192.png'
const retryInterval = 15000
const maxPayloadSize = 65536

function activity(playback, settings, now = Date.now()) {
  if (!settings.discordEnabled || !playback) return null
  const { title, artist, source, cover, playing, offset, duration, playlist } = playback
  const details = settings.discordTitle ? trimmed(title) : ''
  const platform = source === 'youtube' ? 'YouTube' : source === 'soundcloud' ? 'SoundCloud' : ''
  const state = [settings.discordArtist && trimmed(artist), settings.discordSource && platform, !playing && 'Wstrzymano']
    .filter(Boolean).join(' • ')
  let image = ''
  if (settings.discordCover && typeof cover === 'string' && cover.length <= 2048) {
    try {
      const link = new URL(cover)
      if (link.protocol === 'https:' && tracksHosts.test(link.hostname) && !link.username && !link.password) {
        link.search = ''
        link.hash = ''
        image = link.href
      }
    } catch { /* The app logo is the default. */ }
  }
  const elapsed = Number.isFinite(offset) ? Math.min(Math.max(0, offset), 86400) : 0
  const length = Number.isFinite(duration) ? Math.max(elapsed, Math.min(duration, 86400)) : 0
  const start = Math.round((now - elapsed * 1000) / 1000)
  const buttons = [{ label: 'Otwórz MixStream', url: site }]
  const visible = playlist && typeof playlist.id === 'string' && publicId.test(playlist.id)
  if (visible && settings.discordPlaylistButton) {
    const link = new URL(site)
    link.search = new URLSearchParams({ view: 'public', playlist: playlist.id }).toString()
    buttons.push({ label: 'Otwórz playlistę', url: link.href })
  }
  return {
    type: 2,
    details: details || 'MixStream',
    state: state || (playing ? 'Odtwarzanie' : 'Wstrzymano'),
    ...(playing && settings.discordProgress ? { timestamps: { start, ...(length > elapsed ? { end: start + Math.ceil(length) } : {}) } } : {}),
    assets: {
      large_image: image || logo,
      large_text: (visible && settings.discordPlaylistName ? trimmed(playlist.name) : '') || details || 'MixStream',
      ...(image ? { small_image: logo, small_text: 'MixStream' } : {}),
    },
    buttons,
  }
}

function frame(opcode, value) {
  const body = Buffer.from(JSON.stringify(value))
  const header = Buffer.alloc(8)
  header.writeUInt32LE(opcode)
  header.writeUInt32LE(body.length, 4)
  return Buffer.concat([header, body])
}

class DiscordPresence {
  constructor(clientId, onStatus) {
    this.clientId = clientId
    this.onStatus = onStatus
    this.enabled = false
    this.ready = false
    this.generation = 0
    this.desired = null
    this.sent = undefined
    this.lastSend = 0
  }

  update(enabled, desired) {
    this.enabled = enabled
    this.desired = desired
    if (!enabled) {
      this.stop('disabled')
      return
    }
    if (!/^\d{17,22}$/.test(this.clientId) || process.platform !== 'win32') {
      this.onStatus('not-configured')
      return
    }
    if (this.ready) this.publish(!desired)
    else if (!this.socket && !this.timer) this.connect()
  }

  stop(status = 'disabled') {
    this.generation++
    clearTimeout(this.timer)
    clearTimeout(this.sendTimer)
    this.timer = undefined
    this.sendTimer = undefined
    if (this.ready && this.socket?.writable) {
      this.socket.end(frame(1, this.command(null)))
    } else {
      this.socket?.destroy()
    }
    this.socket = undefined
    this.ready = false
    this.sent = undefined
    this.onStatus(status)
  }

  reconnect() {
    this.stop('waiting')
    this.update(this.enabled, this.desired)
  }

  command(value) {
    return { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity: value }, nonce: randomUUID() }
  }

  publish(urgent = false) {
    clearTimeout(this.sendTimer)
    if (!this.ready || !this.socket?.writable) return
    const encoded = JSON.stringify(this.desired)
    if (this.sent === encoded) return
    const wait = urgent ? 0 : Math.max(0, 3200 - (Date.now() - this.lastSend))
    if (wait) {
      this.sendTimer = setTimeout(() => this.publish(), wait)
      return
    }
    this.socket.write(frame(1, this.command(this.desired)))
    this.sent = encoded
    this.lastSend = Date.now()
  }

  connect(index = 0) {
    const generation = this.generation
    const socket = createConnection('\\\\?\\pipe\\discord-ipc-' + index)
    this.socket = socket
    let received = Buffer.alloc(0)
    socket.setTimeout(3000, () => socket.destroy())
    socket.once('connect', () => socket.write(frame(0, { v: 1, client_id: this.clientId })))
    socket.on('error', () => socket.destroy())
    socket.on('data', chunk => {
      received = Buffer.concat([received, chunk])
      while (received.length >= 8) {
        const opcode = received.readUInt32LE()
        const size = received.readUInt32LE(4)
        if (size > maxPayloadSize) { socket.destroy(); return }
        if (received.length < size + 8) return
        const packet = received.subarray(8, size + 8)
        received = received.subarray(size + 8)
        try {
          const message = JSON.parse(packet.toString())
          if (opcode === 2) { socket.destroy(); return }
          if (opcode === 3) socket.write(frame(4, message))
          if (opcode === 1 && message.evt === 'READY' && generation === this.generation) {
            socket.setTimeout(0)
            this.ready = true
            this.onStatus('connected')
            this.publish()
          }
        } catch { socket.destroy(); return }
      }
    })
    socket.once('close', () => {
      if (generation !== this.generation) return
      const wasReady = this.ready
      this.socket = undefined
      this.ready = false
      this.sent = undefined
      if (!this.enabled) return
      if (!wasReady && index < 9) { this.connect(index + 1); return }
      this.onStatus('waiting')
      this.timer = setTimeout(() => { this.timer = undefined; this.connect() }, retryInterval)
    })
  }
}

module.exports = { DiscordPresence, activity, frame }
