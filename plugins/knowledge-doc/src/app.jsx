import { Page, Icon } from './page.jsx'
const id = '@yesgo-dsh/knowledge-doc'
function apply(ctx) {
  const cache = {}
  ctx.slots.inject('main', () =>
    ctx.slots.register({ name: 'main', key: id }, () => <Page ctx={ctx} cache={cache} />),
  )
  ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register({ name: 'sidebar.panellist', id, order: 7, label: () => '知识文档' }, () => (
      <Icon name="book" size={19} />
    )),
  )
}
plugin = { inject: ['slots', 'layout', 'uiWorkspace'], apply }
