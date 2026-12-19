// @ts-check
import { defineConfig } from 'astro/config';
import { satteri } from '@astrojs/markdown-satteri';
import { hastPortfolio } from './src/lib/hast-portfolio.mjs';

// Sitio 100 % estático: 0 B de JavaScript en cliente, CSS solo en archivos externos
// (la CSP no permite estilos inline) y nada incrustado como data: URI.
export default defineConfig({
  site: 'https://johanrave-portfolio.pages.dev',
  output: 'static',
  trailingSlash: 'always',
  build: {
    format: 'directory',
    inlineStylesheets: 'never',
    assets: '_astro',
  },
  compressHTML: true,
  prefetch: false,
  devToolbar: { enabled: false },
  markdown: {
    // Sin resaltado: Shiki escribe atributos style= que la CSP bloquearía.
    syntaxHighlight: false,
    processor: satteri({ hastPlugins: [hastPortfolio] }),
  },
  vite: {
    build: {
      sourcemap: false,
      assetsInlineLimit: 0,
    },
  },
});
