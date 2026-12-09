import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// Clean web hosting configuration (desktop-first web app)
const productionSupabaseOrigin = 'https://xehofylbcgftqbprfkzn.supabase.co';

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  let origin;
  if (env.VITE_SUPABASE_URL) origin = new URL(env.VITE_SUPABASE_URL).origin;
  for (const key of [env.VITE_SUPABASE_ANON_KEY, env.VITE_SUPABASE_PUBLISHABLE_KEY]) {
    let claims;
    try { claims = JSON.parse(Buffer.from((key || '').split('.')[1] || '', 'base64url').toString()); } catch { /* non-JWT key */ }
    if (key?.startsWith('sb_secret_') || claims?.role === 'service_role') {
      throw new Error('Privileged Supabase credentials are invalid in Vite browser configuration.');
    }
  }
  if (mode === 'demo' && (origin || env.VITE_SUPABASE_ANON_KEY || env.VITE_SUPABASE_PUBLISHABLE_KEY)) {
    throw new Error('Clear the Vite Supabase URL and keys before starting demo mode.');
  }
  if (command === 'serve' && origin === productionSupabaseOrigin) {
    throw new Error('The local server cannot use the production AquaBest database. Start demo or approved staging mode.');
  }
  if (mode === 'staging' && (!origin || origin === productionSupabaseOrigin || origin !== process.env.AQUABEST_STAGING_ORIGIN)) {
    throw new Error('Staging requires an explicit non-production AQUABEST_STAGING_ORIGIN matching its Vite URL.');
  }
  return {
    base: mode === 'pages' ? '/AquaBest/' : '/',
    plugins: [react()],
    server: {
      host: mode === 'demo' || mode === 'staging' ? '127.0.0.1' : true,
      allowedHosts: mode === 'demo' || mode === 'staging' ? [] : true,
    },
  };
});
