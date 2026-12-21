import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { copyFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'

const root = mkdtempSync(join(tmpdir(), 'knowledge-doc-'))
const env = {
  PATH: process.env.PATH,
  HOME: join(root, 'home'),
  DSH_HOME: join(root, 'dsh'),
  DSH_TELEMETRY_DISABLED: '1',
  npm_config_update_notifier: 'false',
}
const cli = (...args) => execFileSync('dsh', args, { cwd: root, env, encoding: 'utf8' })
function install(url) {
  const cwd = fileURLToPath(new URL(url, import.meta.url))
  const [pack] = JSON.parse(
    execFileSync(
      'npm',
      ['pack', '--workspaces=false', '--offline', '--ignore-scripts', '--json', '--pack-destination', root],
      { cwd, env, encoding: 'utf8' },
    ),
  )
  assert.ok(!pack.files.some((f) => /^(src|test|node_modules)\//.test(f.path)))
  if (url === '../') assert.ok(pack.files.some((f) => f.path === 'dist/client.js'))
  cli('plugin', '--profile', 'web', 'add', '--offline', '--save-exact', join(root, pack.filename))
}
async function boot(phase) {
  const proc = spawn(
    'dsh',
    ['web', '--patch', join(root, 'check.yml'), '--no-open', '--host', '127.0.0.1', '--port', '0'],
    { cwd: root, env: { ...env, KDOC_TEST: phase } },
  )
  const closed = once(proc, 'close')
  let output = ''
  for (const pipe of [proc.stdout, proc.stderr]) pipe.on('data', (data) => (output += data))
  try {
    for (let i = 0; i < 260 && proc.exitCode === null; i++) {
      await wait(100)
      if (output.includes('KDOC_OK ' + phase)) {
        console.log('✓ DSH Web', phase)
        return
      }
      if (output.includes('KDOC_FAILED') || output.includes('did not activate')) break
    }
    throw Error(output.replace(/\?token=\S+/g, '').slice(-2500) || 'DSH startup timed out')
  } finally {
    if (proc.exitCode === null) proc.kill('SIGTERM')
    const timer = setTimeout(() => proc.kill('SIGKILL'), 8000)
    try {
      await closed
    } finally {
      clearTimeout(timer)
    }
  }
}
try {
  mkdirSync(env.HOME)
  const fixture = join(root, 'node_modules', '@yesgo-dsh', 'kdoc-fixture')
  mkdirSync(fixture, { recursive: true })
  writeFileSync(
    join(fixture, 'package.json'),
    JSON.stringify({ name: '@yesgo-dsh/kdoc-fixture', type: 'module', main: './index.js' }),
  )
  copyFileSync(new URL('probe.mjs', import.meta.url), join(fixture, 'index.js'))
  writeFileSync(
    join(root, 'check.yml'),
    "- insert:\n    - id: kdoc-check\n      name: '@yesgo-dsh/kdoc-fixture'\n",
  )
  install('../')
  await boot('solo')
  install('../../doc-expert/')
  await boot('create')
  await boot('resume')
  cli('plugin', '--profile', 'web', 'remove', '@yesgo-dsh/knowledge-doc')
  assert.ok(cli('web', '--dump-config').includes('id: preset-doc-expert'))
  await boot('absent')
} finally {
  rmSync(root, { recursive: true, force: true })
}
