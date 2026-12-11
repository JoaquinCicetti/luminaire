import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// `--mode demo` builds a backend-free site: the simulator runs in the browser.
export default defineConfig(({ mode }) => ({
  plugins: [react()],
  // Relative asset paths so the demo can be hosted under any sub-path.
  base: mode === 'demo' ? './' : '/',
  server: {
    port: 5173,
    proxy: { '/api': 'http://127.0.0.1:3000' },
  },
}));
