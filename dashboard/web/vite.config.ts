import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The build is committed, so that starting the dashboard needs neither Node nor a network.
export default defineConfig({
  plugins: [react()],
  build: { outDir: '../static', emptyOutDir: true },
  server: { proxy: { '/api': 'http://127.0.0.1:8000' } },
})
