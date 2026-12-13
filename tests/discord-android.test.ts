import { describeDiscordActivity } from '../src/android-discord'
import { expect, test } from 'vitest'

const options = {
  enabled: true, title: true, artist: true, cover: true, source: true, progress: true,
  playlistName: true, playlistButton: true,
}
const t = (pl: string) => pl
const track = {
  key: 'current', source: 'youtube' as const, title: 'Track', artist: 'Artist',
  cover: 'https://i.ytimg.com/vi/abc/hqdefault.jpg?access_token=secret',
  duration: 100, offset: 20, playing: true,
}
const now = 1765663000000

test('Android presence requires opt-in and clears on pause', () => {
  expect(describeDiscordActivity({ ...options, enabled: false }, track, t, null, now)).toBeNull()
  expect(describeDiscordActivity(options, { ...track, playing: false }, t, null, now)).toBeNull()
})

test('Android presence shares only a confirmed public playlist and removes credentials from artwork', () => {
  const unknown = describeDiscordActivity(options, {
    ...track, playlist: { id: 'private-playlist', name: 'Private' },
  }, t, null, now)
  expect(unknown).toMatchObject({
    playlistId: '', playlistName: '', artwork: 'https://i.ytimg.com/vi/abc/hqdefault.jpg', state: 'Artist • YouTube',
  })
  const playlist = { id: '7107dc75-9758-4857-b55b-2ff4a9f50ac3', name: 'Public' }
  const visible = describeDiscordActivity(options, { ...track, playlist }, t, null, now)
  expect(visible).toMatchObject({ playlistId: playlist.id, playlistName: playlist.name, start: now / 1000 - 20, end: now / 1000 + 80 })
  expect(describeDiscordActivity(options, track, t, null, now)).toMatchObject({ playlistId: '', playlistName: '' })
})
