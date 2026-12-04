import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { buildInfo, buildRevision, WEB_SERVICE } from './server/src/config/build-info.ts'
import { buildConnectionProfile } from './src/utils/connectionEnvironment.ts'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const profile = buildConnectionProfile({ ...loadEnv(mode, process.cwd(), 'VITE_'), ...process.env, DEV: mode === 'development' })
  return {
  base: './',
  // Vite's mode name and NODE_ENV can differ for `build --mode development`.
  // The runtime must use the same explicit environment as the packaged profile.
  define: { 'import.meta.env.VITE_APP_ENV': JSON.stringify(profile.environment), 'import.meta.env.VITE_BUILD_REVISION': JSON.stringify(buildRevision(process.env.BUILD_REVISION)) },
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'public-build-revision',
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'build-info.json', source: JSON.stringify(buildInfo(WEB_SERVICE, process.env.BUILD_REVISION)) + '\n' })
        this.emitFile({ type: 'asset', fileName: 'client-environment.json', source: JSON.stringify(profile) + '\n' })
      },
    },
  ],
  }
})

