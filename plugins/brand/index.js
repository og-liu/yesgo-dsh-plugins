/**
 * @yesgo-dsh/brand — Host half.
 *
 * Stores the brand name and an uploaded logo under the DSH home, and serves
 * them to the Client half through the official webServer route API.
 * The Client half owns all rendering; this file has no UI.
 */
import { mkdirSync, readFileSync, writeFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'

const DIR_SELF = dirname(fileURLToPath(import.meta.url))
const DEFAULT_LOGO = join(DIR_SELF, 'assets', 'default-logo.png')
const HOME = process.env.DSH_HOME || join(homedir(), '.dsh')
const DATA_DIR = join(HOME, 'yesgo-brand')
const CONFIG_FILE = join(DATA_DIR, 'config.json')
const BASE = '/yesgo-brand'
const LOGO_EXTS = ['png', 'jpg', 'webp']
const MAX_BODY_BYTES = 4 * 1024 * 1024
const MAX_LOGO_BYTES = 2 * 1024 * 1024
const MIME = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
}

const DEFAULTS = Object.freeze({
  name: 'YesGo',
  fontSize: 28,
  welcome: '一切皆可配置',
  welcomeFontSize: 28,
  heroLogoSize: 72,
  heroNameSize: 38,
  sidebarLogoSize: 50,
})
const LIMITS = Object.freeze({
  fontSize: [12, 28],
  welcomeFontSize: [12, 44],
  heroLogoSize: [16, 72],
  heroNameSize: [12, 56],
  sidebarLogoSize: [16, 64],
})

function ensureDir() {
  mkdirSync(DATA_DIR, { recursive: true })
}

function clampNumber(value, fallback, min, max) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, Math.round(number)))
}

function normalizeConfig(value) {
  const name = typeof value?.name === 'string' ? value.name.trim().slice(0, 40) : ''
  const welcome = typeof value?.welcome === 'string' ? value.welcome.trim().slice(0, 40) : ''
  return {
    name: name || DEFAULTS.name,
    fontSize: clampNumber(value?.fontSize, DEFAULTS.fontSize, ...LIMITS.fontSize),
    welcome: welcome || DEFAULTS.welcome,
    welcomeFontSize: clampNumber(value?.welcomeFontSize, DEFAULTS.welcomeFontSize, ...LIMITS.welcomeFontSize),
    heroLogoSize: clampNumber(value?.heroLogoSize, DEFAULTS.heroLogoSize, ...LIMITS.heroLogoSize),
    heroNameSize: clampNumber(value?.heroNameSize, DEFAULTS.heroNameSize, ...LIMITS.heroNameSize),
    sidebarLogoSize: clampNumber(value?.sidebarLogoSize, DEFAULTS.sidebarLogoSize, ...LIMITS.sidebarLogoSize),
  }
}

function readConfig() {
  try {
    return normalizeConfig(JSON.parse(readFileSync(CONFIG_FILE, 'utf8')))
  } catch {
    return normalizeConfig()
  }
}

function writeConfig(config) {
  ensureDir()
  const tmp = join(DATA_DIR, `.config-${process.pid}-${Date.now()}.tmp`)
  writeFileSync(tmp, JSON.stringify(normalizeConfig(config), null, 2), 'utf8')
  renameSync(tmp, CONFIG_FILE)
}

function customLogoFile() {
  for (const ext of LOGO_EXTS) {
    const file = join(DATA_DIR, `logo.${ext}`)
    try {
      if (statSync(file).isFile()) return { file, ext }
    } catch {
      // not present
    }
  }
  return undefined
}

function removeCustomLogos() {
  for (const ext of LOGO_EXTS) {
    try {
      rmSync(join(DATA_DIR, `logo.${ext}`), { force: true })
    } catch {
      // best effort
    }
  }
}

function logoUrl(custom) {
  if (custom === undefined) return `${BASE}/logo?v=default`
  try {
    return `${BASE}/logo?v=${Math.floor(statSync(custom.file).mtimeMs)}`
  } catch {
    return `${BASE}/logo?v=default`
  }
}

function publicConfig() {
  const config = readConfig()
  const custom = customLogoFile()
  return {
    ...config,
    hasLogo: custom !== undefined,
    logoUrl: logoUrl(custom),
  }
}

function sendJson(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(body)
}

function fromLoopback(req) {
  const address = req?.socket?.remoteAddress || ''
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(new Error('请求体过大'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

async function readJson(req) {
  const buffer = await readBody(req)
  const text = buffer.toString('utf8')
  if (!text.trim()) return {}
  const value = JSON.parse(text)
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('请求体必须是 JSON 对象')
  }
  return value
}

function detectImage(buffer) {
  if (buffer.length >= 8
    && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47
    && buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a) {
    return { ext: 'png', mime: MIME.png }
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ext: 'jpg', mime: MIME.jpg }
  }
  if (buffer.length >= 12
    && buffer.toString('ascii', 0, 4) === 'RIFF'
    && buffer.toString('ascii', 8, 12) === 'WEBP') {
    return { ext: 'webp', mime: MIME.webp }
  }
  return undefined
}

function parseImageDataUrl(value) {
  if (typeof value !== 'string') throw new Error('缺少图片数据')
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=\s]+)$/.exec(value)
  if (match === null) throw new Error('只支持 PNG/JPEG/WebP 图片')
  const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64')
  if (buffer.length === 0) throw new Error('图片内容为空')
  if (buffer.length > MAX_LOGO_BYTES) throw new Error('图片不能超过 2MB')
  const detected = detectImage(buffer)
  if (detected === undefined) throw new Error('图片格式不是 PNG/JPEG/WebP')
  return { buffer, ext: detected.ext, mime: detected.mime }
}

function serveLogo(res, custom) {
  const file = custom?.file
  const mime = custom === undefined ? MIME.png : MIME[custom.ext]
  try {
    const body = readFileSync(custom === undefined ? DEFAULT_LOGO : file)
    res.writeHead(200, {
      'content-type': mime,
      'content-length': body.length,
      'cache-control': 'no-cache',
      'x-content-type-options': 'nosniff',
    })
    res.end(body)
  } catch {
    sendJson(res, 404, { ok: false, error: 'Logo 不存在' })
  }
}

const routes = [
  {
    kind: 'exact',
    path: `${BASE}/get`,
    handler: async (req, res) => {
      if (!fromLoopback(req)) return sendJson(res, 403, { ok: false, error: '仅本机可访问' })
      sendJson(res, 200, { ok: true, cfg: publicConfig() })
    },
  },
  {
    kind: 'exact',
    path: `${BASE}/save`,
    handler: async (req, res) => {
      if (!fromLoopback(req)) return sendJson(res, 403, { ok: false, error: '仅本机可访问' })
      try {
        const body = await readJson(req)
        const current = readConfig()
        const name = typeof body.name === 'string' ? body.name.trim() : current.name
        if (name.length === 0) return sendJson(res, 400, { ok: false, error: '品牌名不能为空' })
        if (name.length > 40) return sendJson(res, 400, { ok: false, error: '品牌名不能超过 40 个字符' })
        const welcome = typeof body.welcome === 'string' ? body.welcome.trim() : current.welcome
        if (welcome.length > 40) return sendJson(res, 400, { ok: false, error: '欢迎语不能超过 40 个字符' })
        writeConfig(normalizeConfig({
          ...current,
          ...body,
          name,
          welcome,
        }))
        sendJson(res, 200, { ok: true, cfg: publicConfig() })
      } catch (error) {
        sendJson(res, 400, { ok: false, error: error instanceof Error ? error.message : String(error) })
      }
    },
  },
  {
    kind: 'exact',
    path: `${BASE}/logo`,
    handler: async (req, res) => {
      if (!fromLoopback(req)) return sendJson(res, 403, { ok: false, error: '仅本机可访问' })
      if (req.method === 'GET' || req.method === 'HEAD') {
        const custom = customLogoFile()
        return serveLogo(res, custom)
      }
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'Method Not Allowed' })
      try {
        const body = await readJson(req)
        const image = parseImageDataUrl(body.dataUrl)
        ensureDir()
        removeCustomLogos()
        const target = join(DATA_DIR, `logo.${image.ext}`)
        const tmp = join(DATA_DIR, `.logo-${process.pid}-${Date.now()}.tmp`)
        writeFileSync(tmp, image.buffer)
        renameSync(tmp, target)
        sendJson(res, 200, { ok: true, cfg: publicConfig() })
      } catch (error) {
        sendJson(res, 400, { ok: false, error: error instanceof Error ? error.message : String(error) })
      }
    },
  },
  {
    kind: 'exact',
    path: `${BASE}/reset`,
    handler: async (req, res) => {
      if (!fromLoopback(req)) return sendJson(res, 403, { ok: false, error: '仅本机可访问' })
      try {
        removeCustomLogos()
        try {
          rmSync(CONFIG_FILE, { force: true })
        } catch {
          // best effort
        }
        sendJson(res, 200, { ok: true, cfg: publicConfig() })
      } catch (error) {
        sendJson(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) })
      }
    },
  },
]

export const inject = ['webServer']

export function apply(ctx) {
  const webServer = ctx.webServer ?? ctx.get?.('webServer')
  if (!webServer) {
    console.warn('[yesgo-brand] webServer 不可用，品牌配置未注册')
    return
  }
  for (const route of routes) {
    ctx.effect(() => webServer.register(route))
  }
  console.log(`[yesgo-brand] 已注册 ${routes.length} 条路由（${BASE}）`)
}
