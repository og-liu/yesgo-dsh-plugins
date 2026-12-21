import { build } from 'esbuild'
import { readFileSync, copyFileSync } from 'node:fs'
const { name } = JSON.parse(readFileSync('package.json', 'utf8'))
const license = readFileSync('node_modules/fflate/LICENSE', 'utf8')
await build({
  entryPoints: ['src/app.jsx'],
  outfile: 'dist/client.js',
  format: 'iife',
  bundle: true,
  minify: true,
  charset: 'utf8',
  target: 'chrome118',
  legalComments: 'inline',
  loader: { '.css': 'text' },
  banner: {
    js: `/*! SheetJS CE (C) SheetJS, Apache-2.0. See SheetJS-LICENSE.txt. */
/*! fflate - ${license} */
window.__ModuleLoader__.load({ id: '${name}', factory(require) {
const React = require('react')
let plugin`,
  },
  footer: { js: 'return plugin } })' },
})
copyFileSync('node_modules/xlsx/LICENSE', 'dist/SheetJS-LICENSE.txt')
