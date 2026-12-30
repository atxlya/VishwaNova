import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The build is committed, so that starting the dashboard needs neither Node nor a network.
// Each page is its own folder, which the server's static files already know how to serve. 404.html is served for the rest.
export default defineConfig({
  plugins: [react()],
  appType: 'mpa',
  build: {
    outDir: '../static',
    emptyOutDir: true,
    rollupOptions: { input: ['index.html', 'app/index.html', 'how/index.html', 'evidence/index.html', '404.html'] },
  },
  server: { proxy: { '/api': 'http://127.0.0.1:8000' } },
})
