import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  // GitHub Pages is served from https://buggybutlearning.github.io/LoRA-Image-Prep/
  // so the base path must match the repository name
  base: '/LoRA-Image-Prep/',
  server: {
    port: 3000,
    open: true
  }
})
