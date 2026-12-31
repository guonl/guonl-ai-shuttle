import { defineConfig } from 'vite'
export default defineConfig({
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (
            /\/node_modules\/@(codemirror|lezer)\/(lang-|legacy-modes|javascript|python|yaml|markdown|json|html|css)/.test(
              id,
            )
          )
            return 'syntax'
          if (/\/node_modules\/@(codemirror|lezer)\//.test(id))
            return 'editorCore'
          if (id.includes('/node_modules/@xterm/')) return 'xterm'
          if (/\/node_modules\/(react|react-dom|scheduler)\//.test(id))
            return 'react'
        },
      },
    },
  },
})
