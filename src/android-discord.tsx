import { useEffect, useRef, useState } from 'react'
import { android, onAndroidActive } from './android'
import type { PresencePlayback } from './presence'
import type { Translate } from './ui'
import { isPublicPlaylistId } from './model'

const defaults = {
  enabled: false, title: true, artist: true, cover: true, source: true, progress: true,
  playlistName: false, playlistButton: true,
}
const settingsKey = 'mixstream.android.discord.v1'
type Options = typeof defaults
export type DiscordStatus = 'unavailable' | 'missing' | 'ready' | 'waiting' | 'connected'
export type DiscordActivity = {
  title: string; state: string; artwork: string; playlistId: string; playlistName: string
  siteLabel: string; playlistLabel: string; start: number; end: number
}

function readOptions(): Options {
  const values = { ...defaults }
  try {
    const saved = JSON.parse(localStorage.getItem(settingsKey) ?? '{}')
    for (const key of Object.keys(defaults) as (keyof Options)[]) {
      if (typeof saved?.[key] === 'boolean') values[key] = saved[key]
    }
  } catch { /* Start with sharing turned off when preferences cannot be read. */ }
  return values
}

function text(value = '') {
  return [...value.trim()].slice(0, 100).join('')
}

function publicArtwork(value = '') {
  if (!value || value.length > 2048) return ''
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && /(^|\.)(ytimg\.com|sndcdn\.com)$/.test(url.hostname) &&
        !url.username && !url.password && !url.port) {
      url.search = ''
      url.hash = ''
      return url.href
    }
  } catch { /* MixStream's public logo is the default. */ }
  return ''
}

export function useAndroidDiscord() {
  const [options, setOptions] = useState(readOptions)
  const [status, setStatus] = useState<DiscordStatus>('unavailable')

  useEffect(() => {
    const plugin = android
    if (!plugin) return
    let disposed = false
    const refresh = () => void plugin.getDiscordStatus().then(result => {
      if (!disposed) setStatus(result.status)
    }, () => {})
    const sub = plugin.addListener('discordStatus', result => {
      if (!disposed) setStatus(result.status)
    })
    const foreground = onAndroidActive(active => { if (active) refresh() })
    refresh()
    return () => {
      disposed = true
      foreground?.()
      void sub.then(listener => listener.remove(), () => {})
    }
  }, [])

  function change(key: keyof Options, value: boolean) {
    const next = { ...options, [key]: value }
    setOptions(next)
    try { localStorage.setItem(settingsKey, JSON.stringify(next)) } catch { /* Session-only preference. */ }
  }

  return { options, status, change }
}

type SentActivity = { key: string; activity: DiscordActivity }

export function describeDiscordActivity(
  options: Options, playback: PresencePlayback, t: Translate, previous: SentActivity | null, now = Date.now(),
): DiscordActivity | null {
  if (!options.enabled || !playback.playing) return null
  const playlist = playback.playlist && isPublicPlaylistId(playback.playlist.id) ? playback.playlist : undefined
  const offset = Number.isFinite(playback.offset) ? Math.min(86400, Math.max(0, playback.offset)) : 0
  const newStart = options.progress ? Math.floor(now / 1000 - offset) : 0
  const oldStart = previous?.activity.start ?? 0
  const start = newStart && oldStart && previous?.key === playback.key && Math.abs(newStart - oldStart) < 3
    ? oldStart : newStart
  return {
    title: (options.title && text(playback.title)) || 'MixStream',
    state: [options.artist && text(playback.artist), options.source && (playback.source === 'youtube' ? 'YouTube' : 'SoundCloud')]
      .filter(Boolean).join(' • '),
    artwork: options.cover ? publicArtwork(playback.cover) : '',
    playlistId: options.playlistButton ? playlist?.id ?? '' : '',
    playlistName: options.playlistName ? text(playlist?.name) : '',
    siteLabel: t('Otwórz MixStream', 'Open MixStream'),
    playlistLabel: t('Otwórz playlistę', 'Open playlist'),
    start,
    end: start && Number.isFinite(playback.duration) && playback.duration > offset
      ? start + Math.ceil(Math.min(86400, playback.duration)) : 0,
  }
}

export function useAndroidPresence(options: Options, playback: PresencePlayback | null, t: Translate) {
  const sent = useRef<SentActivity | null>(null)
  useEffect(() => {
    if (!android) return
    const previous = sent.current
    const activity = playback ? describeDiscordActivity(options, playback, t, previous) : null
    if (!activity || !playback) {
      if (previous) void android.setDiscordActivity({ activity: null }).catch(() => {})
      sent.current = null
      return
    }
    if (previous?.key === playback.key && JSON.stringify(previous.activity) === JSON.stringify(activity)) return
    const update = { key: playback.key, activity }
    sent.current = update
    void android.setDiscordActivity({ activity }).catch(() => { if (sent.current === update) sent.current = null })
  }, [options, playback, t])
  useEffect(() => () => { void android?.setDiscordActivity({ activity: null }).catch(() => {}) }, [])
}

export function AndroidDiscordSettings({ t, state }: { t: Translate; state: ReturnType<typeof useAndroidDiscord> }) {
  if (!android) return null
  const { options, status, change } = state
  const labels: Record<DiscordStatus, string> = {
    unavailable: t('Integracja jest niedostępna w tej wersji.', 'Integration is unavailable in this build.'),
    missing: t('Zainstaluj Discord na telefonie i zaloguj się.', 'Install Discord on this phone and sign in.'),
    ready: t('Gotowe. Włącz utwór, żeby pokazać status.', 'Ready. Play a track to show your status.'),
    waiting: t('Czekam na połączenie. Otwórz Discord i sprawdź logowanie.', 'Waiting for Discord. Open Discord and check sign-in.'),
    connected: t('Aktywność wysłana do Discorda.', 'Activity sent to Discord.'),
  }
  const row = (key: keyof Options, label: string) => <label className="setting-row" key={key}>
    {label}
    <input type="checkbox" checked={options[key]} disabled={status === 'unavailable' || (key !== 'enabled' && !options.enabled)}
      onChange={event => change(key, event.target.checked)} />
  </label>
  return <section className="settings-card">
    <h2>Discord</h2>
    <p className="muted">{t('Wybrane dane o słuchaniu trafią do Discorda i mogą pojawić się na Twoim profilu.',
      'Selected listening information goes to Discord and can show on your profile.')}</p>
    {row('enabled', t('Udostępniaj aktywność słuchania', 'Share listening activity'))}
    {row('title', t('Tytuł utworu', 'Track title'))}
    {row('artist', t('Wykonawca', 'Artist'))}
    {row('cover', t('Okładka utworu', 'Track artwork'))}
    {row('source', t('Platforma źródłowa', 'Source platform'))}
    {row('progress', t('Postęp odtwarzania', 'Playback progress'))}
    {row('playlistName', t('Nazwa publicznej playlisty', 'Public playlist name'))}
    {row('playlistButton', t('Przycisk „Otwórz playlistę”', 'Open playlist button'))}
    <p className="muted" role="status">{options.enabled || status === 'unavailable' ? labels[status] : t('Wyłączono', 'Off')}</p>
    <button className="button subtle" disabled={!options.enabled || status === 'unavailable'}
      onClick={() => void android?.reconnectDiscord().catch(() => {})}>{t('Połącz ponownie', 'Reconnect')}</button>
  </section>
}
