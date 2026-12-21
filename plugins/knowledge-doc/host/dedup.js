import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// Only read handbooks bundled by an installed YesGo role, never caller-supplied paths.
export async function sources(ctx, id) {
  const sources = []
  const doc = await ctx.agentPresets.readDocument(id)
  const persona = doc.content.match(/^[ \t]*prefix:[ \t]*([|>][-+]?[\t ]*\n(?:[ \t]+.*\n)*)/m)
  if (persona) {
    const lines = persona[1].split('\n').slice(1)
    const indent = lines[0]?.search(/\S/)
    const end = lines.findIndex((s) => s.trim() && s.search(/\S/) < indent)
    sources.push({ name: '岗位设定', text: lines.slice(0, end < 0 ? undefined : end).join('\n') })
  }
  if (!/^[a-z][a-z0-9-]*$/.test(id) || !doc.content.includes('@yesgo-dsh/' + id + '/package.json'))
    return sources
  const root = join(ctx.profileContext.dir, 'node_modules', '@yesgo-dsh', id, 'skills')
  try {
    if (!lstatSync(root).isDirectory()) return sources
    for (const entry of readdirSync(root, { withFileTypes: true }).slice(0, 64)) {
      if (!entry.isDirectory() || entry.name.startsWith('kdoc-')) continue
      const file = join(root, entry.name, 'SKILL.md')
      const stat = lstatSync(file, { throwIfNoEntry: false })
      if (stat?.isFile() && stat.size <= 512 * 1024)
        sources.push({
          name: entry.name,
          text: readFileSync(file, 'utf8').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, ''),
        })
    }
  } catch {
    /* Missing optional handbooks do not block a new binding. */
  }
  return sources
}

const normalize = (text) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')
function grams(text) {
  const result = new Set()
  for (let i = 0; i + 4 <= text.length; i++) result.add(text.slice(i, i + 4))
  return result
}

export function judge(body, sources) {
  const text = normalize(body)
  if (!sources.length || text.length < 4) return { status: 'unknown' }
  const parts = grams(text)
  let best
  for (const source of sources) {
    const native = grams(normalize(source.text))
    if (!native.size) continue
    let hits = 0
    for (const part of parts) if (native.has(part)) hits++
    const cover = hits / parts.size,
      cosine = hits / Math.sqrt(parts.size * native.size)
    const short = text.length < 200
    const duplicate = short
      ? cover >= 0.98 && cosine >= 0.6
      : cover >= 0.8 || (cosine >= 0.85 && cover >= 0.5)
    const status = duplicate ? 'duplicate' : short || cover >= 0.55 || cosine >= 0.6 ? 'partial' : 'distinct'
    if (!best || duplicate || cover > best.cover) best = { status, source: source.name, cover, cosine, short }
    if (duplicate) break
  }
  return best ?? { status: 'unknown' }
}
