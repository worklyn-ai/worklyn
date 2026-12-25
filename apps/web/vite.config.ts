import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { paneCss } from './pane-css.ts';

const apiPort = process.env.WORKLYN_PORT ?? '5690';

const desktopCss = (): Plugin => ({
  name: 'worklyn-desktop-css',
  enforce: 'pre',
  transform: (code, id) =>
    /[\\/]desktop[\\/]desktop\.css$/.test(id.split('?')[0]!)
      ? { code: paneCss(code), map: null }
      : null,
});

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), desktopCss()],
  resolve: {
    alias: { '@': resolve(import.meta.dirname, 'src') },
  },
  server: {
    proxy: { '/api': `http://127.0.0.1:${apiPort}` },
  },
  build: {
    // Built apart (`--mode desktop`), into the same folder: shared files would be cut to suit
    // both, and the web's first visit would download more.
    emptyOutDir: mode !== 'desktop',
    rolldownOptions: {
      input: mode === 'desktop' ? 'desktop.html' : 'index.html',
      output: {
        // Long-lived vendor chunks: app updates don't re-download the libraries.
        codeSplitting: {
          groups: [
            {
              name: 'react',
              test: /node_modules[\\/](react|react-dom|react-router|scheduler)[\\/]/,
            },
            {
              name: 'motion',
              test: /node_modules[\\/](motion|motion-dom|motion-utils|framer-motion)[\\/]/,
            },
            { name: 'vendor', test: /node_modules/ },
          ],
        },
      },
    },
  },
}));
