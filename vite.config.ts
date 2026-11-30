import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    proxy: {
      '/api': { target: 'http://localhost:3001', changeOrigin: true },
    },
  },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'three-core', test: /three.core/, priority: 30 },
            { name: 'three-renderer', test: /node_modules.*three/, priority: 20 },
            { name: 'math', test: /node_modules.*katex/, priority: 20 },
            { name: 'react', test: /node_modules.*(react|scheduler)/, priority: 10 },
          ],
        },
      },
    },
  },
})
