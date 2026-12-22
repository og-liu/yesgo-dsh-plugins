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
const root = mkdtempSync(join(tmpdir(), 'dev-rabbit-'))
const home = join(root, 'home')
const env = {
  PATH: process.env.PATH, HOME: home, DSH_HOME: join(root, 'dsh'),
  DSH_TELEMETRY_DISABLED: '1', npm_config_update_notifier: 'false'
}
const cli = (...args) => execFileSync('dsh', args, { cwd: root, env, encoding: 'utf8' })
const name = '@yesgo-dsh/dev-rabbit'
const role = 'dev-rabbit'
const overlay = join(root, 'check.yml')

async function boot(phase) {
  const proc = spawn('dsh', ['web', '--patch', overlay, '--no-open', '--host', '127.0.0.1', '--port', '0'],
    { cwd: root, env: { ...env, DEV_RABBIT_TEST: phase, MARKET_MODULE: new URL('../../skill-market/index.js', import.meta.url).href } })
  const closed = once(proc, 'close')
  let output = ''
  for (const pipe of [proc.stdout, proc.stderr]) pipe.on('data', data => { output += data })
  try {
    for (let i = 0; i < 300 && proc.exitCode === null; i++) {
      await wait(100)
      if (output.includes('DEV_RABBIT_OK ' + phase)) return
      if (output.includes('DEV_RABBIT_FAILED')) break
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
  writeFileSync(overlay, '- insert:\n    - id: dev-rabbit-check\n      name: ./probe.mjs\n')
  const manifest = JSON.parse(readFileSync(join(pkgDir, 'package.json')))
  const [pack] = JSON.parse(execFileSync('npm',
    ['pack', '--offline', '--ignore-scripts', '--workspaces=false', '--json', '--pack-destination', root],
    { cwd: pkgDir, env, encoding: 'utf8' }))
  assert.deepEqual(pack.files.map(f => f.path).sort(), [...manifest.files, 'package.json'].sort())
  const install = file => cli('plugin', '--profile', 'web', 'add', '--offline', '--save-exact', file)
  install(join(root, pack.filename))
  install('@yesgo-dsh/skill-market@link:' + fileURLToPath(new URL('../../skill-market/', import.meta.url)))
  await boot('create')
  console.log('✓ New plugin and existing copies, separate sessions, first version, version choice and export')
  await boot('resume')
  console.log('✓ Cold restart, same chat and retained changes')
  cli('plugin', '--profile', 'web', 'remove', name)
  const config = cli('web', '--dump-config')
  assert.ok(!config.includes('id: preset-' + role))
  assert.ok(config.includes('id: preset-standard'))
  console.log('✓ Uninstall keeps standard preset')
} finally {
  rmSync(root, { recursive: true, force: true })
}
