// Run from the plugin directory after reviewing a public release commit.
// Only paths and file hashes go into the catalog.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { catalog } from './src/market.js'
import { safePath } from './src/drafts.js'

const [filename, name, commit] = process.argv.slice(2)
const data = JSON.parse(readFileSync(filename, 'utf8'))
const item = catalog(data).find((x) => x.name === name)
if (!item?.directory || !/^[a-f0-9]{40}$/.test(commit)) throw Error('未提供有效条目及完整提交号')
const tree = commit + ':plugins/' + item.directory
const git = (...args) => execFileSync('git', args)
const pkg = JSON.parse(git('show', tree + '/package.json'))
if (pkg.name !== name || !item.history.includes(pkg.version)) throw Error('非清单内版本')
const files = {}
for (const line of git('ls-tree', '--full-tree', '-r', '-z', tree).toString().split('\0').filter(Boolean)) {
  const [mode, path] = line.split('\t')
  if (!mode.startsWith('100') || !safePath(path)) throw Error('需要人工审核文件 ' + path)
  files[path] = createHash('sha256')
    .update(git('show', tree + '/' + path))
    .digest('hex')
}
item.sources ??= {}
item.sources[pkg.version] = { commit, files }
catalog(data)
writeFileSync(filename, JSON.stringify(data, null, 2) + '\n')
