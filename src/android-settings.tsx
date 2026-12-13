import { useEffect, useState } from 'react'
import { ArrowDownToLine, RefreshCw } from 'lucide-react'
import { App } from '@capacitor/app'
import { android, onAndroidActive, type Update } from './android'
import type { Translate } from './ui'

type Status = 'idle' | 'checking' | 'latest' | 'available' | 'downloading' | 'permission' | 'installer' | 'error'

export function useAndroidUpdates() {
  const [version, setVersion] = useState('')
  const [status, setStatus] = useState<Status>('idle')
  const [update, setUpdate] = useState<Update>()
  const [percent, setPercent] = useState(0)
  const [lastCheck, setLastCheck] = useState<Date>()
  const [dismissedUpdate, setDismissedUpdate] = useState<string>()

  async function check() {
    if (!android) return
    setStatus('checking')
    try {
      const result = await android.checkUpdate()
      setUpdate(result.update)
      setStatus(result.update ? 'available' : 'latest')
    } catch { setStatus('error') }
    finally { setLastCheck(new Date()) }
  }

  async function install() {
    if (!android || !update) return
    setPercent(0)
    setStatus('downloading')
    try {
      const result = await android.installUpdate({ tag: update.tag })
      setStatus(result.permissionRequired ? 'permission' : 'installer')
    } catch { setStatus('error') }
  }

  useEffect(() => {
    if (!android) return
    void App.getInfo().then(info => setVersion(info.version), () => {})
    const sub = android.addListener('updateProgress', value => setPercent(value.percent))
    void check()
    return () => { void sub.then(listener => listener.remove()) }
  }, [])

  useEffect(() => onAndroidActive(active => {
    if (active && status === 'installer') void check()
  }), [status])

  return { version, status, update, percent, check, install, lastCheck, dismissedUpdate, setDismissedUpdate }
}

export function AndroidSettings({ t, state }: { t: Translate; state: ReturnType<typeof useAndroidUpdates> }) {
  if (!android) return null
  const { version, status, update, percent, check, install, lastCheck } = state
  const labels: Record<Status, string> = {
    idle: '', checking: t('Sprawdzam dostępność aktualizacji…', 'Checking for updates…'),
    latest: t('Masz najnowszą wersję.', 'You are up to date.'),
    available: t('Nowa wersja jest gotowa do pobrania.', 'A new version is available.'),
    downloading: t('Pobieranie i sprawdzanie APK', 'Downloading and verifying the APK'),
    permission: t('Zezwól na instalowanie aplikacji z MixStream w ustawieniach Androida. Po powrocie wybierz ponownie „Pobierz i zainstaluj”.',
      'Allow installs from MixStream in Android settings. Return and tap “Download and install” again.'),
    installer: t('Dokończ aktualizację w instalatorze Androida.', 'Finish the update in Android’s installer.'),
    error: t('Nie udało się sprawdzić lub zweryfikować aktualizacji. Spróbuj ponownie.', 'Could not check or verify the update. Try again.'),
  }
  const busy = status === 'checking' || status === 'downloading'
  return <section className="settings-card">
    <h2 className="android-update-heading"><img src="./icon.svg" width={22} height={22} alt="" />
      {t('Aktualizacje MixStream', 'MixStream updates')}</h2>
    <p>MixStream Android {version}</p>
    {labels[status] && <p className="muted" role="status">{labels[status]}</p>}
    {lastCheck && <p className="muted">{t('Ostatnie sprawdzenie', 'Last checked')} {lastCheck.toLocaleString()}</p>}
    {update && <>
      <strong>MixStream Android {update.version}</strong>
      {update.notes && <p className="android-update-notes">{update.notes}</p>}
    </>}
    {status === 'downloading' && <progress max={100} value={percent}
      aria-label={labels.downloading}>{percent}%</progress>}
    <div className="button-row">
      <button className="button" disabled={busy} onClick={() => void check()}><RefreshCw size={17} />
        {t('Sprawdź aktualizacje', 'Check for updates')}</button>
      {update && <button className="button primary" disabled={busy} onClick={() => void install()}><ArrowDownToLine size={17} />
        {t('Pobierz i zainstaluj', 'Download and install')}</button>}
    </div>
    <div className="android-update-links">
      <a href="https://snipergames.github.io/MixStream/" target="_blank" rel="noopener noreferrer">{t('Strona MixStream', 'MixStream website')}</a>
      <a href="https://github.com/SniperGames/MixStream-Apps" target="_blank" rel="noopener noreferrer">{t('Kod na GitHubie', 'Source on GitHub')}</a>
      <a href="https://github.com/SniperGames/MixStream-Apps/releases?q=android" target="_blank" rel="noopener noreferrer">{t('Historia zmian', 'Changelog')}</a>
      <a href="https://github.com/SniperGames/MixStream-Apps/issues" target="_blank" rel="noopener noreferrer">{t('Zgłoś błąd', 'Report an issue')}</a>
    </div>
  </section>
}

export function AndroidUpdateNotice({ t, state, onSettings }: { t: Translate; state: ReturnType<typeof useAndroidUpdates>; onSettings(): void }) {
  if (!android || state.status !== 'available' || !state.update || state.update.tag === state.dismissedUpdate) return null
  const { tag, version, notes } = state.update
  return <div className="desktop-update-notice" role="status">
    <strong>{t('Dostępna aktualizacja MixStream', 'MixStream update available')} {version}</strong>
    {notes && <p className="android-update-notes">{notes}</p>}
    <div className="dialog-actions">
      <button className="button" onClick={() => state.setDismissedUpdate(tag)}>{t('Przypomnij później', 'Remind me later')}</button>
      <button className="button primary" onClick={() => { onSettings(); void state.install() }}><ArrowDownToLine size={16} />
        {t('Pobierz i zainstaluj', 'Download and install')}</button>
    </div>
  </div>
}
