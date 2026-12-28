import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { copyFileSync } from 'node:fs'
import path from 'path'

/**
 * GitHub Pages 用の SPA フォールバック。
 * Pages は存在しないパス（/Lifolio/account/analysis など）に 404.html を返すため、
 * index.html と同じ内容の 404.html を出力しておくと、サブページの再読み込みや
 * URL直開きでもアプリが起動し、React Router がその画面を表示する。
 * （HTTPステータスは 404 のままだが、画面は正常に表示される）
 */
function spaFallback404(): Plugin {
  let outDir = ''
  return {
    name: 'spa-fallback-404',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir)
    },
    closeBundle() {
      copyFileSync(path.join(outDir, 'index.html'), path.join(outDir, '404.html'))
    },
  }
}

export default defineConfig({
  plugins: [react(), spaFallback404()],
  base: '/Lifolio/',
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
})
