import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { alphaTab } from '@coderline/alphatab-vite'
import type { Plugin } from 'vite'
import { createReadStream, copyFileSync, mkdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = path.dirname(fileURLToPath(import.meta.url))
const alphaTabDist = path.resolve(projectRoot, 'node_modules/@coderline/alphatab/dist')
const namDist = path.resolve(projectRoot, 'node_modules/neural-amp-modeler-wasm/dist')

const contentTypes: Record<string, string> = {
  '.eot': 'application/vnd.ms-fontobject',
  '.flac': 'audio/flac',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.nam': 'application/json; charset=utf-8',
  '.ogg': 'audio/ogg',
  '.otf': 'font/otf',
  '.sf2': 'audio/soundfont',
  '.sf3': 'audio/soundfont',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.wav': 'audio/wav',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2'
}

const alphaTabAssets = (): Plugin => ({
  name: 'tab-engine-alphatab-assets',
  configureServer(server) {
    server.middlewares.use('/alphatab', (req, res, next) => {
      const requestPath = decodeURIComponent((req.url ?? '').split('?')[0] ?? '')
      const filePath = path.resolve(alphaTabDist, requestPath.replace(/^[/\\]+/, ''))
      const relativeFilePath = path.relative(alphaTabDist, filePath)

      if (relativeFilePath.startsWith('..') || path.isAbsolute(relativeFilePath)) {
        res.statusCode = 403
        res.end('Forbidden')
        return
      }

      try {
        const stats = statSync(filePath)
        if (!stats.isFile()) {
          next()
          return
        }

        const contentType = contentTypes[path.extname(filePath)]
        if (contentType) {
          res.setHeader('Content-Type', contentType)
        }
        createReadStream(filePath).pipe(res)
      } catch {
        next()
      }
    })
  },
  closeBundle() {
    const outDir = path.resolve(projectRoot, 'dist')
    const fontOutDir = path.join(outDir, 'alphatab/font')
    const soundfontOutDir = path.join(outDir, 'alphatab/soundfont')
    mkdirSync(fontOutDir, { recursive: true })
    mkdirSync(soundfontOutDir, { recursive: true })

    for (const file of ['Bravura.woff2', 'Bravura.woff', 'Bravura.otf', 'Bravura-OFL.txt']) {
      copyFileSync(path.join(alphaTabDist, 'font', file), path.join(fontOutDir, file))
    }
    for (const file of ['sonivox.sf3', 'LICENSE', 'README.md']) {
      copyFileSync(path.join(alphaTabDist, 'soundfont', file), path.join(soundfontOutDir, file))
    }
  }
})

const namAssets = (): Plugin => ({
  name: 'tab-engine-nam-assets',
  configureServer(server) {
    server.middlewares.use('/nam', (req, res, next) => {
      const requestPath = decodeURIComponent((req.url ?? '').split('?')[0] ?? '')
      const filePath = path.resolve(namDist, requestPath.replace(/^[/\\]+/, ''))
      const relativeFilePath = path.relative(namDist, filePath)

      if (relativeFilePath.startsWith('..') || path.isAbsolute(relativeFilePath)) {
        res.statusCode = 403
        res.end('Forbidden')
        return
      }

      try {
        const stats = statSync(filePath)
        if (!stats.isFile()) {
          next()
          return
        }

        const contentType = contentTypes[path.extname(filePath)]
        if (contentType) {
          res.setHeader('Content-Type', contentType)
        }
        createReadStream(filePath).pipe(res)
      } catch {
        next()
      }
    })
  },
  closeBundle() {
    const outDir = path.resolve(projectRoot, 'dist')
    const namOutDir = path.join(outDir, 'nam')
    mkdirSync(namOutDir, { recursive: true })

    for (const file of ['nam-worklet.js', 'nam-engine.wasm']) {
      copyFileSync(path.join(namDist, file), path.join(namOutDir, file))
    }
  }
})

const preloadPrimaryFont = (): Plugin => ({
  name: 'tab-engine-preload-primary-font',
  transformIndexHtml: {
    order: 'post',
    handler(_html, ctx) {
      const bundle = ctx.bundle
      if (!bundle) return []

      const primaryFontAsset = Object.keys(bundle).find(fileName =>
        /(?:^|\/)Geist-VariableFont_wght-[^/]+\.(?:woff2|ttf)$/i.test(fileName)
      )
      if (!primaryFontAsset) return []

      const isWoff2 = primaryFontAsset.endsWith('.woff2')
      return [
        {
          tag: 'link',
          attrs: {
            rel: 'preload',
            href: `./${primaryFontAsset.replace(/^\/+/, '')}`,
            as: 'font',
            type: isWoff2 ? 'font/woff2' : 'font/ttf',
            crossorigin: 'anonymous'
          },
          injectTo: 'head'
        }
      ]
    }
  }
})

// https://vite.dev/config/
export default defineConfig({
  base: './',
  plugins: [react(), alphaTab({ assetOutputDir: false }), alphaTabAssets(), namAssets(), preloadPrimaryFont()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'react-vendor',
              test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/,
              priority: 20
            }
          ]
        }
      }
    }
  },
  server: {
    watch: {
      awaitWriteFinish: {
        stabilityThreshold: 100,
        pollInterval: 20
      }
    }
  },
  optimizeDeps: {
    exclude: ['@coderline/alphatab']
  }
})
