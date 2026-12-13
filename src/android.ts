import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { App } from '@capacitor/app'
import type { DiscordActivity, DiscordStatus } from './android-discord'

export const isAndroid = Capacitor.getPlatform() === 'android' && Capacitor.isNativePlatform()
export const androidCallback = 'io.github.snipergames.mixstream://auth/callback'
const pendingKey = 'mixstream-android-login'

export type MediaState = {
  source: 'youtube' | 'soundcloud'
  title: string
  artist: string
  position: number
  duration: number
  playing: boolean
  paused: boolean
}
export type Update = { version: string; versionCode: number; notes: string; tag: string }
type EdgeResult = { ok: boolean; data: unknown }
type MediaCommand = { action: 'play' | 'pause' | 'resume' | 'previous' | 'next' | 'seek'; position?: number }

interface AndroidBridge {
  storageGet(args: { key: string }): Promise<{ value: string | null }>
  storageSet(args: { key: string; value: string }): Promise<void>
  storageRemove(args: { key: string }): Promise<void>
  openLogin(args: { url: string }): Promise<void>
  edge(args: { name: string; body: Record<string, unknown>; token?: string }): Promise<EdgeResult>
  setMedia(args: { media: MediaState | null }): Promise<void>
  getDiscordStatus(): Promise<{ status: DiscordStatus }>
  setDiscordActivity(args: { activity: DiscordActivity | null }): Promise<void>
  reconnectDiscord(): Promise<void>
  addListener(name: 'discordStatus', fn: (event: { status: DiscordStatus }) => void): Promise<PluginListenerHandle>
  checkUpdate(): Promise<{ update?: Update }>
  installUpdate(args: { tag: string }): Promise<{ permissionRequired?: boolean }>
  addListener(name: 'media', fn: (event: MediaCommand) => void): Promise<PluginListenerHandle>
  addListener(name: 'updateProgress', fn: (event: { percent: number }) => void): Promise<PluginListenerHandle>
}

export const android = isAndroid ? registerPlugin<AndroidBridge>('MixStreamAndroid') : undefined
export const androidStorage = {
  getItem: async (key: string) => (await android!.storageGet({ key })).value,
  setItem: (key: string, value: string) => android!.storageSet({ key, value }),
  removeItem: (key: string) => android!.storageRemove({ key }),
}

export async function beginAndroidLogin(url: string, flowId?: string) {
  await androidStorage.setItem(pendingKey, JSON.stringify({ flowId, createdAt: Date.now() }))
  try {
    await android!.openLogin({ url })
  } catch (error) {
    await androidStorage.removeItem(pendingKey)
    throw error
  }
}

export function googleCallback(raw: string): URL | undefined {
  try {
    const url = new URL(raw)
    if (url.protocol === 'io.github.snipergames.mixstream:' && url.host === 'auth' &&
        url.pathname === '/callback' && !url.username && !url.password && !url.hash) return url
  } catch { /* Ignore unrelated deep links. */ }
}

export function listenForAndroidLogin(exchange: (code: string, flowId?: string) => Promise<void>) {
  if (!android) return
  let queue = Promise.resolve()
  const accept = (event: { url: string }) => {
    const callback = googleCallback(event.url)
    if (!callback) return
    queue = queue.then(async () => {
      const pending = await androidStorage.getItem(pendingKey)
      if (!pending) return
      const { flowId, createdAt } = JSON.parse(pending) as { flowId?: string; createdAt: number }
      if (Date.now() - createdAt > 15 * 60 * 1000) throw new Error('Expired sign-in')
      const code = callback.searchParams.get('code')
      if (!code || code.length > 1024) throw new Error('Missing authorization code')
      await exchange(code, flowId)
      await androidStorage.removeItem(pendingKey)
    }).catch(() => {
      window.dispatchEvent(new Event('mixstream-android-login-error'))
    })
  }
  void App.addListener('appUrlOpen', accept).then(() => App.getLaunchUrl()).then(event => {
    if (event) accept(event)
  }).catch(() => {})
}

export function onAndroidBack(handler: () => void) {
  if (!android) return
  const subscription = App.addListener('backButton', handler)
  return () => { void subscription.then(listener => listener.remove()) }
}

export function onAndroidActive(handler: (active: boolean) => void) {
  if (!android) return
  const subscription = App.addListener('appStateChange', state => handler(state.isActive))
  return () => { void subscription.then(listener => listener.remove()) }
}

export function minimizeAndroid() {
  void App.minimizeApp()
}

let appVisible = true
export function youtubeMayPlay() {
  return !isAndroid || (appVisible && !document.hidden)
}

if (isAndroid) onAndroidActive(active => { appVisible = active })
