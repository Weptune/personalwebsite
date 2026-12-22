import { getNowPlaying } from '../src/lib/now-playing.js';

export default async function handler(req, res) {
  // CORS Headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  // Cache settings: Cache for 5 seconds to reduce rate limits
  res.setHeader('Cache-Control', 'public, s-maxage=5, stale-while-revalidate=5');

  return res.status(200).json(await getNowPlaying((key) => process.env[key]));
}
