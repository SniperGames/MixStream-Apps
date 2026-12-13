import { useEffect, useState } from 'react'
import { cloud } from './cloud'
import { isPublicPlaylistId } from './model'

export type PresencePlayback = {
  key: string; source: 'youtube' | 'soundcloud'; title?: string; artist?: string; cover?: string
  duration: number; offset: number; playing: boolean
  playlist?: { id: string; name: string }
}

export function usePublicPlayback({ enabled, owner, playlistId, ownPlaylistIsPublic, playback }: {
  enabled: boolean; owner?: string; playlistId: string | null; ownPlaylistIsPublic?: boolean; playback: PresencePlayback | null
}) {
  const candidate = enabled && cloud && playback && playlistId &&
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
  return playback ? { ...playback, playlist: publicPlaylist ? { id: publicPlaylist.id, name: publicPlaylist.name } : undefined } : null
}
