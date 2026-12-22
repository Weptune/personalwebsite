// Gets the SPOTIFY_REFRESH_TOKEN that the homepage music section needs.
//
//   node scripts/spotify_token.mjs
//
// The Spotify app (https://developer.spotify.com/dashboard) must list this
// redirect URI exactly: http://127.0.0.1:8888/callback
// Spotify ends each token after 6 months, so run this again when songs stop showing.

import http from 'node:http'
import { randomBytes } from 'node:crypto'
import { createInterface } from 'node:readline/promises'

const PORT = 8888
const REDIRECT_URI = `http://127.0.0.1:${PORT}/callback`

const rl = createInterface({ input: process.stdin, output: process.stdout })
const ask = async (name) =>
  (process.env[name] || (await rl.question(`${name}: `))).trim()
const clientId = await ask('SPOTIFY_CLIENT_ID')
const clientSecret = await ask('SPOTIFY_CLIENT_SECRET')
rl.close()

const state = randomBytes(16).toString('hex')
const loginUrl = `https://accounts.spotify.com/authorize?${new URLSearchParams({
  response_type: 'code',
  client_id: clientId,
  scope: 'user-read-currently-playing user-read-recently-played',
  redirect_uri: REDIRECT_URI,
  state,
})}`

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, REDIRECT_URI)
  if (url.pathname !== '/callback') return res.writeHead(404).end()

  const finish = (message, code) => {
    res.end(`${message} You can close this tab.`)
    server.close()
    server.closeAllConnections()
    process.exitCode = code
  }

  if (url.searchParams.get('state') !== state) {
    return res.writeHead(400).end('This sign-in did not start from the script.')
  }
  const code = url.searchParams.get('code')
  if (!code) {
    console.error(`\nSpotify refused: ${url.searchParams.get('error')}`)
    return finish('Spotify refused the sign-in.', 1)
  }

  try {
    const tokenRes = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: REDIRECT_URI,
      }),
    })
    const body = await tokenRes.json()
    if (!body.refresh_token) {
      throw new Error(body.error_description || body.error || `status ${tokenRes.status}`)
    }
    console.log(`\nSPOTIFY_REFRESH_TOKEN (keep it secret):\n\n${body.refresh_token}\n`)
    finish('Done. Your token is in the terminal.', 0)
  } catch (error) {
    console.error(`\nCould not get a token: ${error.message}`)
    finish('Could not get a token. See the terminal.', 1)
  }
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`\nOpen this address and sign in to Spotify:\n\n${loginUrl}\n`)
})
