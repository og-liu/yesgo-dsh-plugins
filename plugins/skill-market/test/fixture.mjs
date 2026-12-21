// Synthetic versions keep update and editing tests independent of npm releases.
export function fixtureCatalog() {
  const history = ['0.1.3', '0.1.4', '0.1.5', '0.1.6']
  const sources = Object.fromEntries(
    history.map((version, i) => [
      version,
      {
        commit: String(i + 1).repeat(40),
        files: { 'package.json': 'a'.repeat(64) },
      },
    ]),
  )
  return {
    schema: 1,
    items: [
      {
        name: '@yesgo-dsh/brand',
        title: '品牌配置',
        kind: 'plugin',
        category: '界面定制',
        description: '品牌',
        version: '0.1.6',
        history,
        directory: 'brand',
        sources,
        commit: sources['0.1.6'].commit,
        conflicts: ['yesgo-dsh-brand'],
      },
    ],
  }
}
