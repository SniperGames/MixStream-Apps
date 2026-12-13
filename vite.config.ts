import { readFileSync } from 'node:fs'
import { loadEnv } from 'vite'
import { defineConfig } from 'vitest/config'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), ['VITE_', 'MIXSTREAM_'])
  return {
    base: './',
    build: { target: 'es2022' },
    plugins: [{
      name: 'mixstream-app-build',
      apply: 'build',
      transformIndexHtml(html) {
        // Capacitor lays out the Android WebView inside the system bars.
        return mode === 'android' ? html.replace('viewport-fit=cover', 'viewport-fit=auto') : html
      },
      generateBundle() {
        this.emitFile({
          type: 'asset', fileName: 'desktop-config.json',
          source: JSON.stringify({
            publishableKey: env.VITE_SUPABASE_PUBLISHABLE_KEY,
            updatePublicKey: env.MIXSTREAM_UPDATE_PUBLIC_KEY || readFileSync('apps/windows/update-public.pem', 'utf8'),
            testFeed: env.MIXSTREAM_TEST_FEED,
          }),
        })
      },
    }],
    test: { include: ['src/**/*.test.ts', 'tests/**/*.test.ts'] },
  }
})
