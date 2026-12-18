import { build } from 'esbuild'
import { readFileSync } from 'node:fs'
import { catalog, id } from './src/market.js'

// Only the initial experience release includes the explicitly marked demo catalog.
const manifest = JSON.parse(readFileSync('package.json', 'utf8'))
const demo = process.argv.includes('--demo') ||
  (process.argv.includes('--package') && manifest.version === '0.1.0')
const data = JSON.parse(readFileSync(demo ? 'test/demo.json' : 'catalog.json', 'utf8'))
catalog(data)
if (data.remote && new URL(data.remote).protocol !== 'https:') throw Error('Remote catalog must use HTTPS')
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
  define: { __DEMO__: String(demo), __CATALOG__: JSON.stringify(data) },
  banner: {
    js: `/*! fflate - ${license} */
window.__ModuleLoader__.load({ id: '${id}', factory(require) {
    const React = require('react')
    let plugin`,
  },
  footer: { js: 'return plugin } })' },
})
