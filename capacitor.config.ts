import type { CapacitorConfig } from '@capacitor/cli'

export default {
  appId: 'io.github.snipergames.mixstream',
  appName: 'MixStream',
  webDir: 'dist',
  plugins: { SystemBars: { insetsHandling: 'native', style: 'DARK' } },
  android: { path: 'apps/android', backgroundColor: '#13121a' },
  server: { hostname: 'io.github.snipergames.mixstream', androidScheme: 'https' },
} satisfies CapacitorConfig
