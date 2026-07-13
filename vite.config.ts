import { defineConfig } from 'vitest/config';

const PRODUCTION_CSP = "default-src 'self'; base-uri 'self'; object-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; media-src 'self' blob:; connect-src 'self'; worker-src 'self'; frame-src 'none'; form-action 'self'";

export default defineConfig(({ command }) => ({
  plugins: command === 'build'
    ? [{
        name: 'production-content-security-policy',
        transformIndexHtml: (html) => html.replace('</head>', `    <meta http-equiv="Content-Security-Policy" content="${PRODUCTION_CSP}" />\n  </head>`)
      }]
    : [],
  test: {
    environment: 'node',
    globals: true,
    include: ['tests/**/*.test.ts'],
    setupFiles: ['tests/setup.ts']
  }
}));
