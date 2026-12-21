// Optional integration check. Needs the DSH CLI on PATH, no model credentials.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'

const pkgDir = fileURLToPath(new URL('../', import.meta.url))
const root = mkdtempSync(join(tmpdir(), 'doc-expert-'))
const home = join(root, 'home')
const env = {
  PATH: process.env.PATH, HOME: home, DSH_HOME: join(root, 'dsh'),
  DSH_TELEMETRY_DISABLED: '1', npm_config_update_notifier: 'false'
}
const cli = (...args) => execFileSync('dsh', args, { cwd: root, env, encoding: 'utf8' })
const name = '@yesgo-dsh/doc-expert'
const role = 'doc-expert'
const overlay = join(root, 'check.yml')

async function boot(phase) {
  const proc = spawn('dsh', ['web', '--patch', overlay, '--no-open', '--host', '127.0.0.1', '--port', '0'],
    { cwd: root, env: { ...env, DOC_EXPERT_TEST: phase } })
  const closed = once(proc, 'close')
  let output = ''
  for (const pipe of [proc.stdout, proc.stderr]) pipe.on('data', data => { output += data })
  try {
    for (let i = 0; i < 300 && proc.exitCode === null; i++) {
      await wait(100)
      if (output.includes('DOC_EXPERT_OK ' + phase)) return
      if (output.includes('DOC_EXPERT_FAILED')) break
    }
    throw new Error(output.replace(/\?token=\S+/g, '').slice(-2000) || 'DSH startup timed out')
  } finally {
    if (proc.exitCode === null) proc.kill('SIGTERM')
    const timer = setTimeout(() => proc.kill('SIGKILL'), 8000)
    try { await closed } finally { clearTimeout(timer) }
  }
}

try {
  mkdirSync(home)
  copyFileSync(new URL('./probe.mjs', import.meta.url), join(root, 'probe.mjs'))
  writeFileSync(overlay, '- insert:\n    - id: doc-expert-check\n      name: ./probe.mjs\n')
  const manifest = JSON.parse(readFileSync(join(pkgDir, 'package.json')))
  const [pack] = JSON.parse(execFileSync('npm',
    ['pack', '--offline', '--ignore-scripts', '--workspaces=false', '--json', '--pack-destination', root],
    { cwd: pkgDir, env, encoding: 'utf8' }))
  assert.deepEqual(pack.files.map(f => f.path).sort(), [...manifest.files, 'package.json'].sort())
  const install = file => cli('plugin', '--profile', 'web', 'add', '--offline', '--save-exact', file)
  // Generate an older fixture from the same published files. No registry lookups.
  const old = join(root, 'previous')
  mkdirSync(old)
  for (const path of manifest.files) {
    mkdirSync(join(old, path, '..'), { recursive: true })
    copyFileSync(join(pkgDir, path), join(old, path))
  }
  writeFileSync(join(old, 'package.json'), JSON.stringify({ ...manifest, version: '0.0.0' }))
  const patch = join(old, manifest.dsh.bundle.patch)
  writeFileSync(patch, readFileSync(patch, 'utf8').replace('name: 文档兔', 'name: 文档兔旧版'))
  const [prior] = JSON.parse(execFileSync('npm',
    ['pack', '--offline', '--ignore-scripts', '--json', '--pack-destination', root],
    { cwd: old, env, encoding: 'utf8' }))
  install(join(root, prior.filename))
  const config = () => cli('web', '--dump-config')
  assert.ok(config().includes('id: preset-' + role))
  await boot('create')
  console.log('✓ Pack, install, scoped tools and manual, two offline turns, file delivery')
  install(join(root, pack.filename))
  await boot('resume')
  console.log('✓ Local upgrade, cold restart and session recovery by saved preset ID')
  await boot('disable')
  assert.ok(!config().includes('id: preset-' + role))
  await boot('enable')
  assert.ok(config().includes('id: preset-' + role))
  console.log('✓ Disable and re-enable via plugin manager')
  cli('plugin', '--profile', 'web', 'remove', name)
  assert.ok(!config().includes('id: preset-' + role))
  assert.ok(config().includes('id: preset-standard'))
  console.log('✓ Uninstall removes only the added declaration')
} finally {
  rmSync(root, { recursive: true, force: true })
}
