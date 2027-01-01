import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// Portal builds are a folder to zip and upload. "page" is one readable HTML
// file that takes three.js from a CDN.
export default defineConfig(({ mode }) => mode === 'page'
  ? {
      plugins: [viteSingleFile({ removeViteModuleLoader: true })],
      build: {
        outDir: 'dist/page', minify: false, modulePreload: false,
        rollupOptions: { external: ['three'], output: { paths: { three: 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js' } } },
      },
    }
  : {
      // LAN play may have no internet, where a font request could hold up the page.
      plugins: mode === 'lan' ? [{ name: 'no-fonts', transformIndexHtml: (h: string) => h.replace(/<link rel="stylesheet"[^>]*googleapis[^>]*>/, '') }] : [],
      base: './', build: { outDir: 'dist/' + mode, modulePreload: false } });
