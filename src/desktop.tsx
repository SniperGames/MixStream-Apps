import { useEffect, useState } from 'react'
import { cloud } from './cloud'
import { isPublicPlaylistId } from './model'
import type { Translate } from './ui'

type Settings = {
  closeToTray: boolean; startOnLogin: boolean; autoDownload: boolean
  discordEnabled: boolean; discordTitle: boolean; discordArtist: boolean; discordCover: boolean
  discordSource: boolean; discordProgress: boolean; discordPlaylistName: boolean; discordPlaylistButton: boolean
}
type Discord = 'disabled' | 'not-configured' | 'waiting' | 'connected'
type UpdateAction = 'check' | 'download' | 'install' | 'schedule' | 'later'
type UpdateStatus = {
  status: 'idle' | 'checking' | 'disabled' | 'current' | 'available' | 'downloading' | 'downloaded' | 'scheduled' | 'installing' | 'error'
  current: string; latest?: string; notes?: string; progress?: number; checkedAt?: number
}
type Playback = {
  key: string; source: 'youtube' | 'soundcloud'; title?: string; artist?: string; cover?: string
  duration: number; offset: number; playing: boolean
  playlist?: { id: string; name: string }
}
type Media = 'toggle' | 'play' | 'pause' | 'previous' | 'next'
type Native = {
  config(): Promise<{ settings: Settings; discord: Discord; update: UpdateStatus; callbackUrl: string; crypto: boolean }>
  settings(patch: Partial<Settings>): Promise<Settings>
  signIn(url: string): Promise<string>
  storage: {
    getItem(key: string): Promise<string | null>
    setItem(key: string, value: string): Promise<void>
    removeItem(key: string): Promise<void>
  }
  edge(name: string, body: Record<string, unknown>, token?: string): Promise<{ ok: boolean; data: unknown }>
  activity(playback: Playback | null): Promise<void>
  reconnectDiscord(): Promise<void>
  update(action: UpdateAction): Promise<UpdateStatus>
  onMedia(listener: (action: Media) => void): () => void
  onDiscord(listener: (status: Discord) => void): () => void
  onUpdate(listener: (status: UpdateStatus) => void): () => void
}
declare global { interface Window { mixstreamDesktop?: Native } }

const desktop = window.mixstreamDesktop
const site = 'https://snipergames.github.io/MixStream/'
const repo = 'https://github.com/SniperGames/MixStream-Apps'

export function useDesktop() {
  const [settings, setSettings] = useState<Settings>()
  const [discord, setDiscord] = useState<Discord>('disabled')
  const [update, setUpdate] = useState<UpdateStatus>()
  const [error, setError] = useState(false)
  const [dismissedUpdate, setDismissedUpdate] = useState<string>()
  useEffect(() => {
    if (!desktop) return
    let disposed = false
    const unsubDiscord = desktop.onDiscord(setDiscord)
    const unsubUpdate = desktop.onUpdate(setUpdate)
    void desktop.config().then(config => {
      if (disposed) return
      setSettings(config.settings)
      setDiscord(config.discord)
      setUpdate(config.update)
    }).catch(() => { if (!disposed) setError(true) })
    return () => { disposed = true; unsubDiscord(); unsubUpdate() }
  }, [])

  async function change(key: keyof Settings, value: boolean) {
    try { setSettings(await desktop?.settings({ [key]: value })); setError(false) }
    catch { setError(true) }
  }
  async function action(value: UpdateAction) {
    try {
      if (value === 'check') setDismissedUpdate(undefined)
      await desktop?.update(value)
      setError(false)
    } catch { setError(true) }
  }
  return { settings, discord, update, error, change, action, dismissedUpdate, setDismissedUpdate }
}
type DesktopState = ReturnType<typeof useDesktop>

export function usePresence({ enabled, owner, playlistId, ownPlaylistIsPublic, playback }: {
  enabled: boolean; owner?: string; playlistId: string | null; ownPlaylistIsPublic?: boolean; playback: Playback | null
}) {
  const candidate = enabled && desktop && cloud && playback && playlistId &&
    (playlistId.startsWith('public:') || (owner && ownPlaylistIsPublic)) ? playlistId : null
  const [confirmed, setConfirmed] = useState<{ candidate: string; owner?: string; id: string; name: string }>()
  useEffect(() => {
    if (!candidate || !cloud) return
    const client = cloud
    const stop = new AbortController()
    async function check() {
      try {
        const scope = AbortSignal.any([stop.signal, AbortSignal.timeout(8000)])
        let id = candidate!.slice('public:'.length)
        if (!candidate!.startsWith('public:')) {
          const result = await client.rpc('get_my_public_playlist_id', { private_playlist_id: candidate }).abortSignal(scope)
          id = !result.error && typeof result.data === 'string' ? result.data : ''
        }
        const { data } = isPublicPlaylistId(id) ? await client.from('public_playlists')
          .select('id,name').eq('id', id).abortSignal(scope).maybeSingle() : { data: null }
        if (!stop.signal.aborted) setConfirmed(data ? { candidate: candidate!, owner, ...data } : undefined)
      } catch {
        if (!stop.signal.aborted) setConfirmed(undefined)
      }
    }
    void check()
    const timer = setInterval(() => void check(), 20000)
    return () => { stop.abort(); clearInterval(timer); setConfirmed(undefined) }
  }, [candidate, owner])

  const publicPlaylist = candidate && confirmed?.candidate === candidate && confirmed.owner === owner ? confirmed : undefined
  useEffect(() => {
    if (!desktop || !enabled) return
    void desktop.activity(playback ? {
      ...playback, playlist: publicPlaylist ? { id: publicPlaylist.id, name: publicPlaylist.name } : undefined,
    } : null).catch(() => {})
  }, [enabled, playback, publicPlaylist])
  useEffect(() => () => { void desktop?.activity(null).catch(() => {}) }, [])
}

export function DesktopSettings({ t, state }: { t: Translate; state: DesktopState }) {
  if (!desktop) return null
  const { settings, discord, update, error, change, action } = state
  const row = (key: keyof Settings, label: string, gated = false) => <label className="setting-row" key={key}>
    {label}<input type="checkbox" checked={settings?.[key] ?? false} disabled={!settings || (gated && !settings.discordEnabled)}
      onChange={event => void change(key, event.target.checked)} />
  </label>
  const discordStatus = {
    disabled: t('Wyłączono', 'Off'), 'not-configured': t('Niedostępny', 'Unavailable'),
    waiting: t('Oczekiwanie na aplikację Discord', 'Waiting for Discord'), connected: t('Połączono', 'Connected'),
  }
  const updateStatus = {
    idle: t('Gotowe do sprawdzenia', 'Ready to check'), checking: t('Sprawdzanie…', 'Checking…'),
    disabled: t('Kanał aktualizacji niedostępny w tej kompilacji', 'Update channel unavailable in this build'),
    current: t('Masz najnowszą wersję', 'Up to date'), available: t('Dostępna nowa wersja', 'Update available'),
    downloading: t('Pobieranie…', 'Downloading…'), downloaded: t('Aktualizacja pobrana', 'Update downloaded'),
    scheduled: t('Instalacja przy zamknięciu', 'Install on exit'), installing: t('Instalowanie…', 'Installing…'),
    error: t('Aktualizacja nie powiodła się', 'Update failed'),
  }
  return <>
    <div className="settings-card">
      <h2>Windows</h2>
      {row('closeToTray', t('Po zamknięciu okna przenieś MixStream do zasobnika', 'Close the window to the system tray'))}
      {row('startOnLogin', t('Uruchamiaj MixStream przy logowaniu do Windows', 'Start MixStream when signing in to Windows'))}
    </div>
    <div className="settings-card">
      <h2>Discord</h2>
      {row('discordEnabled', t('Udostępniaj aktywność słuchania', 'Share listening activity'))}
      {row('discordTitle', t('Tytuł utworu', 'Track title'), true)}
      {row('discordArtist', t('Wykonawca', 'Artist'), true)}
      {row('discordCover', t('Okładka utworu', 'Track artwork'), true)}
      {row('discordSource', t('Platforma źródłowa', 'Source platform'), true)}
      {row('discordProgress', t('Postęp odtwarzania', 'Playback progress'), true)}
      {row('discordPlaylistName', t('Nazwa publicznej playlisty', 'Public playlist name'), true)}
      {row('discordPlaylistButton', t('Przycisk „Otwórz playlistę”', 'Open playlist button'), true)}
      <p className="muted" role="status">{discordStatus[discord]}</p>
      <button className="button subtle" disabled={!settings?.discordEnabled}
        onClick={() => void desktop.reconnectDiscord().catch(() => {})}>{t('Połącz ponownie', 'Reconnect')}</button>
    </div>
    <div className="settings-card">
      <h2>{t('Aktualizacje MixStream', 'MixStream updates')}</h2>
      {update && <>
        <p>MixStream {update.current}{update.latest && update.latest !== update.current ? ' → ' + update.latest : ''}</p>
        <p className="muted" role="status">{updateStatus[update.status]}{update.status === 'downloading' && ' ' + (update.progress ?? 0) + '%'}</p>
        {update.checkedAt && <p className="muted">{t('Ostatnie sprawdzenie', 'Last checked')} {new Date(update.checkedAt).toLocaleString()}</p>}
        {update.notes && <p style={{ whiteSpace: 'pre-wrap' }}>{update.notes}</p>}
        {row('autoDownload', t('Pobieraj aktualizacje automatycznie', 'Download updates automatically'))}
        <div className="button-row">
          <button className="button subtle" disabled={['disabled', 'checking', 'downloading', 'installing'].includes(update.status)}
            onClick={() => void action('check')}>{t('Sprawdź aktualizacje', 'Check for updates')}</button>
          {update.status === 'available' && <button className="button primary"
            onClick={() => void action('download')}>{t('Pobierz', 'Download')}</button>}
          {['downloaded', 'scheduled'].includes(update.status) && <button className="button primary"
            onClick={() => void action('install')}>{t('Zainstaluj i uruchom ponownie', 'Install and restart')}</button>}
          {update.status === 'downloaded' && <button className="button subtle"
            onClick={() => void action('schedule')}>{t('Zainstaluj przy zamknięciu', 'Install on exit')}</button>}
          {update.status === 'scheduled' && <button className="button subtle"
            onClick={() => void action('later')}>{t('Odłóż na później', 'Remind me later')}</button>}
        </div>
      </>}
      {error && <p role="alert">{t('Nie udało się wykonać operacji.', 'The operation failed.')}</p>}
      <div className="button-row">
        <a className="button text" href={site} target="_blank" rel="noreferrer">{t('Strona MixStream', 'MixStream website')}</a>
        <a className="button text" href={repo + '/releases'} target="_blank" rel="noreferrer">{t('Historia zmian', 'Release notes')}</a>
        <a className="button text" href={repo + '/issues'} target="_blank" rel="noreferrer">{t('Zgłoś błąd', 'Report issue')}</a>
      </div>
    </div>
  </>
}

export function DesktopUpdateNotice({ t, state }: { t: Translate; state: DesktopState }) {
  const { update, dismissedUpdate, action, setDismissedUpdate } = state
  if (!update?.latest || update.latest === dismissedUpdate || update.status !== 'available') return null
  return <aside className="desktop-update-notice" aria-label={t('Aktualizacja', 'Update')}>
    <strong>{t('Dostępny MixStream', 'MixStream available')} {update.latest}</strong>
    {update.notes && <p>{update.notes}</p>}
    <div className="button-row">
      <button className="button primary" onClick={() => void action('download')}>{t('Pobierz', 'Download')}</button>
      <button className="button subtle" onClick={() => setDismissedUpdate(update.latest)}>{t('Później', 'Later')}</button>
    </div>
  </aside>
}
