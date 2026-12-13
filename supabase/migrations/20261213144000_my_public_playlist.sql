-- Resolve a catalog entry only for the authenticated playlist owner.
create function public.get_my_public_playlist_id(private_playlist_id text)
returns uuid
language sql stable security definer set search_path = ''
as $$
  select playlist.id
  from public.public_playlists as playlist
  where playlist.owner_id = (select auth.uid())
    and playlist.playlist_id = private_playlist_id
$$;

revoke all on function public.get_my_public_playlist_id(text) from public, anon, authenticated;
grant execute on function public.get_my_public_playlist_id(text) to authenticated;
