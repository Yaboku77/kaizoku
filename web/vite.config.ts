import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * Strips ES-module crossorigin attributes so Vite's IIFE bundle executes
 * cleanly inside Android WebView from file:///android_asset/kaizoku/index.html.
 */
function androidWebViewHtmlPlugin() {
  return {
    name: 'android-webview-html',
    transformIndexHtml: {
      order: 'post' as const,
      handler(html: string) {
        return html
          .replace(/type="module"\s+crossorigin\s*/g, 'defer ')
          .replace(/type="module"\s*/g, 'defer ')
          .replace(/\s+crossorigin/g, '');
      },
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), androidWebViewHtmlPlugin()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    cssCodeSplit: false,
    assetsInlineLimit: 0,
    rollupOptions: {
      maxParallelFileOps: 1,
      output: {
        format: 'iife',
        entryFileNames: 'assets/app.js',
        assetFileNames: 'assets/[name][extname]',
        inlineDynamicImports: true,
      },
    },
  },
  server: {
    port: 5173,
    host: true,
  },
});
