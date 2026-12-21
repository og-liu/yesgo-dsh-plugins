import { build } from 'esbuild'
import { readFileSync } from 'node:fs'
import { catalog, id } from './src/market.js'

import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'

const manifest = JSON.parse(readFileSync('package.json', 'utf8'))
const demo =
  process.argv.includes('--demo') ||
  (process.argv.includes('--package') && ['0.1.0', '0.2.0', '0.2.1', '0.3.0', '0.3.1'].includes(manifest.version))
const data = JSON.parse(readFileSync(demo ? 'preview.json' : 'catalog.json', 'utf8'))
catalog(data)
if (data.remote && new URL(data.remote).protocol !== 'https:') throw Error('Remote catalog must use HTTPS')
if (demo)
  data.remote =
    'https://raw.githubusercontent.com/og-liu/yesgo-dsh-plugins/feat/skill-market/plugins/skill-market/preview.json'
// Only embed reviewed public blobs whose hash matches the preview manifest.
// A shallow checkout can fetch missing historical files at runtime.
const logo = readFileSync('assets/default-logo.png')
const digest = (b) => createHash('sha256').update(b).digest('hex')
const cache = { [digest(logo)]: logo.toString('base64') }
if (demo) {
  const brand = data.items.find((i) => i.name === '@yesgo-dsh/brand')
  for (const { commit, files } of Object.values(brand?.sources ?? {})) {
    for (const [path, hash] of Object.entries(files)) {
      if (cache[hash]) continue
      let bytes
      try {
        bytes = execFileSync('git', ['show', commit + ':plugins/brand/' + path], {
          stdio: ['ignore', 'pipe', 'ignore'],
        })
      } catch {
        continue
      }
      if (digest(bytes) !== hash) throw Error('品牌源码摘要与清单不符')
      cache[hash] = bytes.toString('base64')
    }
  }
}
const license = readFileSync('node_modules/fflate/LICENSE', 'utf8')
await build({
  entryPoints: ['src/app.jsx'],
  bundle: true,
  format: 'iife',
  outfile: 'dist/client.js',
  target: 'chrome118',
  loader: { '.css': 'text' },
  charset: 'utf8',
  legalComments: 'inline',
  define: {
    __CACHE__: JSON.stringify(cache),
    __LOGO__: JSON.stringify(digest(logo)),
    __DEMO__: String(demo),
    __CATALOG__: JSON.stringify(data),
  },
  banner: {
    js: `/*! fflate - ${license} */
window.__ModuleLoader__.load({ id: '${id}', factory(require) {
    const React = require('react')
    let plugin`,
  },
  footer: { js: 'return plugin } })' },
})
