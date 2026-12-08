// @ts-check
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

// Pure static build (SSG). No adapter.
// The existing pages live in public/ and are copied to dist/ unchanged.
export default defineConfig({
  site: 'https://tatsuki-nakamura.com',
  integrations: [
    sitemap({
      filter: (page) =>
        !page.endsWith('/life/') &&
        !page.endsWith('/404/') &&
        !page.endsWith('/404.html'),
    }),
  ],
  build: {
    format: 'directory',
    inlineStylesheets: 'always',
  },
});
