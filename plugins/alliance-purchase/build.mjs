import { build } from 'esbuild'
import { readFileSync } from 'node:fs'
const { name } = JSON.parse(readFileSync('package.json', 'utf8'))
const license = readFileSync('node_modules/fflate/LICENSE', 'utf8')
await build({
  entryPoints: ['src/app.jsx'],
  outfile: 'dist/client.js',
  format: 'iife',
  bundle: true,
  charset: 'utf8',
  target: 'chrome118',
  legalComments: 'inline',
  loader: { '.css': 'text' },
  banner: {
    js: `/*! fflate - ${license} */
window.__ModuleLoader__.load({ id: '${name}', factory(require) {
const React = require('react')
let plugin`,
  },
  footer: { js: 'return plugin } })' },
})
