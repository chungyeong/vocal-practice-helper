import { defineConfig } from 'vitest/config';

const PRODUCTION_CSP = "default-src 'self'; base-uri 'self'; object-src 'none'; script-src 'self' blob:; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; media-src 'self' blob:; connect-src 'self'; worker-src 'self' blob:; frame-src 'none'; form-action 'self'";

// Android asset packaging drops dot-named files, so a chunk named after a `.dist` directory loses its leading dots.
export function chunkFileName(chunk: { name: string }): string {
  return `assets/${chunk.name.replace(/^\.+/, '') || 'chunk'}-[hash].js`;
}

export default defineConfig(({ command }) => ({
  plugins: command === 'build'
    ? [{
        name: 'production-content-security-policy',
        enforce: 'post' as const,
        transformIndexHtml: {
          order: 'post' as const,
          handler: (html: string) => html.replace(
            /(<meta charset="[^"]+" \/>)/,
            `$1\n    <meta http-equiv="Content-Security-Policy" content="${PRODUCTION_CSP}" />`
          )
        }
      }]
    : [],
  build: {
    rollupOptions: {
      output: {
        chunkFileNames: chunkFileName
      }
    }
  },
  worker: {
    rollupOptions: {
      output: {
        entryFileNames: 'assets/[name].js'
      }
    }
  },
  test: {
    environment: 'node',
    globals: true,
    include: ['tests/**/*.test.ts'],
    setupFiles: ['tests/setup.ts']
  }
}));
