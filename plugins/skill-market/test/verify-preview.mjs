// Run with "node test/verify-preview.mjs" and dsh on PATH. No browser or existing profile.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

async function probe(ctx) {
  await ctx.loader.await()
  const { workspace } = await import(new URL('../index.js', import.meta.url))
  const { starter } = await import(new URL('../src/drafts.js', import.meta.url))
  const logo = await readFile(new URL('../assets/default-logo.png', import.meta.url))
  const { name, contents } = starter('plugin-123-456', '测试预览', logo)
  const files = Object.fromEntries(Object.entries(contents).map(([key, data]) => [key, Buffer.from(data).toString('base64')]))
  const run = workspace(ctx.profileContext.dir, undefined, undefined, ctx)
  const { id, path } = await run('create', { name, files, fresh: true })
  async function switchTo(mode) {
    const { confirmation } = await run('previewPlan', { id, mode })
    const result = await run('previewApply', { id, confirmation })
    assert.equal(result.restart, false)
  }
  for (const n of [1, 2, 3]) {
    await writeFile(join(path, 'index.js'), 'export function apply(){console.log("PREVIEW_STARTED_' + n + '")}')
    await switchTo('start')
    if (n === 1) await run('name', { id, directory: 'repeat-preview' })
    const plan = await run('previewPlan', { id, mode: 'install', targetName: '@yesgo-dsh/repeat-preview', version: '0.1.0' })
    assert.equal(plan.officialName, '@yesgo-dsh/repeat-preview')
    await switchTo('stop')
    assert.ok(!(await ctx.pluginManager.listBundles({})).some(b => b.name === name && b.installed))
  }
}

export const inject = ['loader', 'profileContext', 'pluginManager']
export function apply(ctx) {
  setImmediate(() => probe(ctx).then(() => console.log('PREVIEW_OK'), e => console.error('PREVIEW_FAILED', e.message)))
}

if (import.meta.main) {
  const root = await mkdtemp(join(tmpdir(), 'yesgo-preview-'))
  try {
    const home = join(root, 'home')
    await mkdir(home)
    const patch = join(root, 'check.yml')
    await writeFile(patch, '- insert:\n    - id: repeat-preview-test\n      name: ./probe.mjs\n')
    await writeFile(join(root, 'probe.mjs'), 'export { inject, apply } from ' + JSON.stringify(import.meta.url))
    const child = spawn('dsh', ['web', '--patch', patch, '--no-open', '--host', '127.0.0.1', '--port', '0'], {
      cwd: root, env: { PATH: process.env.PATH, HOME: home, DSH_HOME: join(root, 'dsh'), DSH_TELEMETRY_DISABLED: '1' },
    })
    let log = ''
    const closed = once(child, 'close')
    for (const pipe of [child.stdout, child.stderr]) pipe.on('data', data => { log += data })
    try {
      for (let n = 0; n < 600 && child.exitCode === null && !/PREVIEW_(OK|FAILED)/.test(log); n++) await wait(100)
      assert.match(log, /PREVIEW_OK/, log.replace(/\?token=\S+/g, '').slice(-800))
      assert.deepEqual(log.match(/PREVIEW_STARTED_\d/g), ['PREVIEW_STARTED_1', 'PREVIEW_STARTED_2', 'PREVIEW_STARTED_3'])
      console.log('✓ Three distinct revisions loaded and stopped in one DSH Web process')
    } finally {
      if (child.exitCode === null) child.kill('SIGTERM')
      const timeout = setTimeout(() => child.kill('SIGKILL'), 5000)
      try { await closed } finally { clearTimeout(timeout) }
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}
