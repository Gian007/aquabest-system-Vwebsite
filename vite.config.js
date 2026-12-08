import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Clean web hosting configuration (desktop-first web app)
export default defineConfig(({ mode }) => ({
  base: mode === 'pages' ? '/AquaBest/' : '/',
  plugins: [react()],
  server: {
    host: true,
    allowedHosts: true,
  },
}));
