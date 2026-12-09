import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { existsSync, readFileSync } from 'node:fs';

// The backend's address and publishable key live in "FOMO keys.txt" next to this file (or in a .env file).
// When they are present the build connects to the live backend; otherwise the app runs on sample data.
function keysFromFile(): Record<string, string> {
  const f = new URL('./FOMO keys.txt', import.meta.url);
  if (!existsSync(f)) return {};
  const s = readFileSync(f, 'utf8');
  const url = s.match(/Project URL\s*=\s*(\S+)/)?.[1];
  const key = s.match(/Publishable key\s*=\s*(\S+)/)?.[1];
  if (!url || !key || key.startsWith('sb_secret_')) return {}; // never build a secret key into the app
  return { 'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(url), 'import.meta.env.VITE_SUPABASE_KEY': JSON.stringify(key) };
}

export default defineConfig({ plugins: [react()], base: './', define: keysFromFile() });
