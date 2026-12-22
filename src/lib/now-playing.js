// Shared by the Vercel function (api/spotify.json.js) and the local dev route
// (src/pages/api/spotify.json.js).

const DEFAULT_PROFILE_URL =
  'https://open.spotify.com/user/31n42jyzijwe5ckk4aqeidrdoroi?si=5c58209b33d34131'

let accessToken = null
let accessTokenExpiresAt = 0

async function getAccessToken({ clientId, clientSecret, refreshToken }) {
  if (accessToken && Date.now() < accessTokenExpiresAt) return accessToken

  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok || !body.access_token) {
    // invalid_grant means the refresh token expired (Spotify ends them after
    // 6 months) or was revoked: run scripts/spotify_token.mjs again
    throw new Error(
      `Spotify sign-in failed: ${body.error || `status ${res.status}`}`,
    )
  }
  accessToken = body.access_token
  accessTokenExpiresAt = Date.now() + (body.expires_in - 60) * 1000
  return accessToken
}

async function spotifyGet(path, token) {
  const res = await fetch(`https://api.spotify.com/v1${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (res.status === 204) return null
  if (!res.ok) {
    if (res.status === 401) accessToken = null
    throw new Error(`Spotify API returned status ${res.status}`)
  }
  return res.json()
}

// Spotify gives new apps no preview clips, so look for one on iTunes
async function findPreview(title, artist) {
  try {
    const res = await fetch(
      `https://itunes.apple.com/search?term=${encodeURIComponent(`${artist} ${title}`)}&limit=1&media=music`,
    )
    if (!res.ok) return null
    return (await res.json()).results?.[0]?.previewUrl || null
  } catch (e) {
    console.error('Failed to fetch preview from iTunes:', e)
    return null
  }
}

/** The song playing now, or else the last one played. Never throws. */
export async function getNowPlaying(getEnv) {
  const profileUrl = getEnv('PUBLIC_SPOTIFY_PROFILE_URL') || DEFAULT_PROFILE_URL
  const clientId = getEnv('SPOTIFY_CLIENT_ID')?.trim()
  const clientSecret = getEnv('SPOTIFY_CLIENT_SECRET')?.trim()
  const refreshToken = getEnv('SPOTIFY_REFRESH_TOKEN')?.trim()

  if (!clientId || !clientSecret || !refreshToken) {
    return {
      isPlaying: false,
      error:
        'Spotify is not configured. Set SPOTIFY_CLIENT_ID, SPOTIFY_CLIENT_SECRET and SPOTIFY_REFRESH_TOKEN.',
      profileUrl,
    }
  }

  try {
    const token = await getAccessToken({ clientId, clientSecret, refreshToken })
    const current = await spotifyGet('/me/player/currently-playing', token)
    const isPlaying = Boolean(current?.is_playing && current.item)

    let track = current?.item
    let playedAt
    if (!isPlaying) {
      const recent = await spotifyGet('/me/player/recently-played?limit=1', token)
      const last = recent?.items?.[0]
      if (!last) {
        return { isPlaying: false, note: 'No recently played songs.', profileUrl }
      }
      track = last.track
      playedAt = Date.parse(last.played_at)
    }

    const artist = (track.artists || []).map((a) => a.name).join(', ')
    return {
      isPlaying,
      playedAt,
      title: track.name,
      artist,
      album: track.album?.name || '',
      albumImageUrl: track.album?.images?.[0]?.url || '',
      songUrl: track.external_urls?.spotify || '',
      progressMs: isPlaying ? current.progress_ms : undefined,
      durationMs: track.duration_ms,
      previewUrl: await findPreview(track.name, artist),
      source: 'spotify',
      profileUrl,
    }
  } catch (error) {
    return { isPlaying: false, error: error.message, profileUrl }
  }
}
