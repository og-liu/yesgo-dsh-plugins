import { build } from 'esbuild'
import { readFileSync } from 'node:fs'
import { catalog, id } from './src/market.js'

import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'

const data = JSON.parse(readFileSync('catalog.json', 'utf8'))
if (!catalog(data).length) throw Error('不能打包空市场')
data.remote =
  'https://raw.githubusercontent.com/og-liu/yesgo-dsh-plugins/main/plugins/skill-market/catalog.json'
// Only embed reviewed public blobs whose hash matches the generated catalog.
// A shallow checkout can fetch missing historical files at runtime.
const logo = readFileSync('assets/default-logo.png')
const digest = (b) => createHash('sha256').update(b).digest('hex')
const cache = { [digest(logo)]: logo.toString('base64') }
{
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

// Offline browser imports for local previews. Never install dependencies from a draft.
for (const [lib, entry] of [['fflate', 'esm/browser.js'], ['xlsx', 'xlsx.mjs']]) {
  await build({
    entryPoints: ['node_modules/' + lib + '/' + entry],
    outfile: 'dist/preview/' + lib + '.js',
    format: 'esm', minify: true, legalComments: 'inline',
    banner: { js: '/*! ' + lib + '\n' + readFileSync('node_modules/' + lib + '/LICENSE', 'utf8') + '\n*/' },
  })
}
