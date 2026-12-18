// Keep selected sources in memory only. Never import or execute developer code.
const ignore =
  /^(\.|node_modules$|coverage$|__MACOSX$|credentials(?:\.|$)|secrets?(?:\.|$)|id_rsa|id_ed25519|__proto__$|constructor$|prototype$)/i
const fileType = /\.(?:[cm]?[jt]sx?|json|md|ya?ml|css|html|txt|svg|png|jpg|webp)$|^LICENSE$/i
export async function draft(files) {
  const contents = Object.create(null)
  let total = 0,
    skipped = 0
  for (const file of files) {
    const path = file.webkitRelativePath.split('/').slice(1)
    if (
      !path.length ||
      path.some((s) => !s || ignore.test(s) || /[\\:\x00-\x1f]/.test(s)) ||
      !fileType.test(path.at(-1)) ||
      path.at(-1) === 'yesgo-delivery.json'
    ) {
      skipped++
      continue
    }
    total += file.size
    if (total > 8 * 1024 * 1024 || Object.keys(contents).length >= 300)
      throw Error('每个副本最多 300 个文件、8 MB')
    const name = path.join('/')
    if (contents[name]) throw Error('文件路径重复')
    contents[name] = new Uint8Array(await file.arrayBuffer())
  }
  let pkg
  try {
    pkg = JSON.parse(new TextDecoder().decode(contents['package.json']))
  } catch {}
  if (
    typeof pkg?.name !== 'string' ||
    !/^@yesgo-dsh\/[a-z0-9][a-z0-9-]*$/.test(pkg.name) ||
    typeof pkg.version !== 'string' ||
    !pkg.dsh?.bundle?.patch
  )
    throw Error('请选择包含 @yesgo-dsh 插件 package.json 的源码目录')
  return { name: pkg.name, version: pkg.version, contents, skipped }
}
