import { getNowPlaying } from '../../lib/now-playing.js';
import fs from 'fs';
import path from 'path';

function getEnvVariable(key) {
  // 1. Try process.env
  if (typeof process !== 'undefined' && process.env && process.env[key]) {
    return process.env[key];
  }
  // 2. Try import.meta.env safely
  try {
    if (typeof import.meta !== 'undefined' && import.meta && import.meta.env && import.meta.env[key]) {
      return import.meta.env[key];
    }
  } catch (e) {}

  // 3. Read directly from .env file to support live edits without server restart
  try {
    const envPath = path.resolve(process.cwd(), '.env');
    if (fs.existsSync(envPath)) {
      const content = fs.readFileSync(envPath, 'utf8');
      const lines = content.split('\n');
      for (const line of lines) {
        const parts = line.split('=');
        if (parts[0] && parts[0].trim() === key) {
          return parts.slice(1).join('=').trim().replace(/^['"]|['"]$/g, '');
        }
      }
    }
  } catch (e) {
    console.error('Failed to read .env file directly:', e);
  }
  return undefined;
}

export async function GET() {
  return new Response(JSON.stringify(await getNowPlaying(getEnvVariable)), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=5'
    }
  });
}
