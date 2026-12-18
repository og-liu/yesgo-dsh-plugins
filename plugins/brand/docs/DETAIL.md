# YesGo 品牌

把官方 DSH 的侧栏品牌与首页 Hero 品牌行替换为 YesGo 品牌。

## 功能

- 侧栏 Logo（`sidebar.brand.mark`）
- 侧栏品牌名（`sidebar.brand.name`）
- 首页 Hero 品牌行：Logo、品牌名、欢迎语（`conversation.hero.brand.mark`）
- 设置 → 品牌配置：预览、品牌名、Logo、字号、欢迎语、恢复默认

## 设计边界

- 只使用官方 Slots、`ctx.webServer` 路由和主题 token。
- 不修改 DSH 源码，不替换应用根节点，不写官方 DOM 外部。
- 安装时通过 bundle patch 停用官方 `ui-brand-official`，否则单座 Slot 会被官方品牌占用。
- 侧栏 50px/28px 与 Hero 品牌行使用受控 CSS 兼容层：侧栏通过结构化 `:has()` 撑开官方行，Hero 通过官方 mark 槽位渲染整行并隐藏官方标题组。这不是官方 Slot，DSH 升级后需要回归。
- 原生窗口标题、Dock/任务栏图标、启动页属于 Electron 壳，本插件不改。

## 数据

数据保存在：

```text
$DSH_HOME/yesgo-brand/config.json
$DSH_HOME/yesgo-brand/logo.<png|jpg|webp>
```

上传限制：PNG/JPEG/WebP，最大 2MB；拒绝 SVG。写入使用临时文件 + rename。
