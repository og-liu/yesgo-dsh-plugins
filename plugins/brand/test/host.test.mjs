import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))
const home = mkdtempSync(join(tmpdir(), 'yesgo-brand-test-'))
process.env.DSH_HOME = home

const { apply } = await import('../index.js')

const routes = []
const ctx = {
  webServer: {
    register(route) {
      routes.push(route)
      return () => {}
    },
  },
  effect(fn) {
    fn()
  },
}

apply(ctx)

function find(path) {
  const route = routes.find((candidate) => candidate.path === path)
  assert.ok(route, `route ${path} registered`)
  return route
}

function request({ method = 'GET', body, address = '127.0.0.1' }) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(body)])
  req.method = method
  req.socket = { remoteAddress: address }
  const result = { status: 0, headers: {}, body: Buffer.alloc(0) }
  const res = {
    writeHead(status, headers) {
      result.status = status
      result.headers = headers
    },
    end(value) {
      result.body = Buffer.isBuffer(value) ? value : Buffer.from(value ?? '')
    },
  }
  return { req, res, result }
}

async function invoke(path, options = {}) {
  const route = find(path)
  const { req, res, result } = request(options)
  await route.handler(req, res)
  const text = result.body.toString('utf8')
  let json
  try {
    json = JSON.parse(text)
  } catch {
    json = undefined
  }
  return { ...result, json, text }
}

test('get returns defaults', async () => {
  const response = await invoke('/yesgo-brand/get')
  assert.equal(response.status, 200)
  assert.equal(response.json.ok, true)
  assert.equal(response.json.cfg.name, 'YesGo')
  assert.equal(response.json.cfg.hasLogo, false)
  assert.match(response.json.cfg.logoUrl, /v=default/)
  assert.equal(response.json.cfg.fontSize, 28)
  assert.equal(response.json.cfg.welcome, '一切皆可配置')
  assert.equal(response.json.cfg.welcomeFontSize, 28)
  assert.equal(response.json.cfg.heroLogoSize, 72)
  assert.equal(response.json.cfg.heroNameSize, 38)
  assert.equal(response.json.cfg.sidebarLogoSize, 50)
})

test('save persists a trimmed name', async () => {
  const saved = await invoke('/yesgo-brand/save', {
    method: 'POST',
    body: JSON.stringify({ name: '  YesGo Test  ' }),
  })
  assert.equal(saved.status, 200)
  assert.equal(saved.json.cfg.name, 'YesGo Test')

  const read = await invoke('/yesgo-brand/get')
  assert.equal(read.json.cfg.name, 'YesGo Test')
})

test('save rejects empty and oversized names', async () => {
  const empty = await invoke('/yesgo-brand/save', {
    method: 'POST',
    body: JSON.stringify({ name: '   ' }),
  })
  assert.equal(empty.status, 400)

  const huge = await invoke('/yesgo-brand/save', {
    method: 'POST',
    body: JSON.stringify({ name: 'x'.repeat(41) }),
  })
  assert.equal(huge.status, 400)
})

test('upload accepts PNG and serves it', async () => {
  const png = readFileSync(join(here, '..', 'assets', 'default-logo.png'))
  const uploaded = await invoke('/yesgo-brand/logo', {
    method: 'POST',
    body: JSON.stringify({ dataUrl: `data:image/png;base64,${png.toString('base64')}` }),
  })
  assert.equal(uploaded.status, 200)
  assert.equal(uploaded.json.cfg.hasLogo, true)

  const logo = await invoke('/yesgo-brand/logo')
  assert.equal(logo.status, 200)
  assert.equal(logo.headers['content-type'], 'image/png')
  assert.ok(logo.body.length > 0)
})

test('upload rejects SVG and invalid data URLs', async () => {
  const svg = await invoke('/yesgo-brand/logo', {
    method: 'POST',
    body: JSON.stringify({ dataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' }),
  })
  assert.equal(svg.status, 400)

  const junk = await invoke('/yesgo-brand/logo', {
    method: 'POST',
    body: JSON.stringify({ dataUrl: 'data:image/png;base64,bm90LWEtcG5n' }),
  })
  assert.equal(junk.status, 400)
})

test('save persists brand sizes and welcome text', async () => {
  const saved = await invoke('/yesgo-brand/save', {
    method: 'POST',
    body: JSON.stringify({
      name: 'YesGo 品牌',
      fontSize: 20,
      welcome: '测试欢迎语',
      welcomeFontSize: 18,
      heroLogoSize: 60,
      heroNameSize: 30,
      sidebarLogoSize: 40,
    }),
  })
  assert.equal(saved.status, 200)
  assert.equal(saved.json.cfg.fontSize, 20)
  assert.equal(saved.json.cfg.welcome, '测试欢迎语')
  assert.equal(saved.json.cfg.welcomeFontSize, 18)
  assert.equal(saved.json.cfg.heroLogoSize, 60)
  assert.equal(saved.json.cfg.heroNameSize, 30)
  assert.equal(saved.json.cfg.sidebarLogoSize, 40)

  const read = await invoke('/yesgo-brand/get')
  assert.equal(read.json.cfg.welcome, '测试欢迎语')
  assert.equal(read.json.cfg.heroLogoSize, 60)
})

test('save clamps numeric fields to their supported ranges', async () => {
  const saved = await invoke('/yesgo-brand/save', {
    method: 'POST',
    body: JSON.stringify({
      name: 'YesGo',
      fontSize: 999,
      welcomeFontSize: 1,
      heroLogoSize: 999,
      heroNameSize: 1,
      sidebarLogoSize: 999,
    }),
  })
  assert.equal(saved.status, 200)
  assert.equal(saved.json.cfg.fontSize, 28)
  assert.equal(saved.json.cfg.welcomeFontSize, 12)
  assert.equal(saved.json.cfg.heroLogoSize, 72)
  assert.equal(saved.json.cfg.heroNameSize, 12)
  assert.equal(saved.json.cfg.sidebarLogoSize, 64)
})

test('reset restores defaults', async () => {
  const reset = await invoke('/yesgo-brand/reset', { method: 'POST' })
  assert.equal(reset.status, 200)
  assert.equal(reset.json.cfg.name, 'YesGo')
  assert.equal(reset.json.cfg.hasLogo, false)
})

test('non-loopback requests are rejected', async () => {
  const response = await invoke('/yesgo-brand/get', { address: '10.0.0.1' })
  assert.equal(response.status, 403)
})

test.after(() => {
  rmSync(home, { recursive: true, force: true })
})
