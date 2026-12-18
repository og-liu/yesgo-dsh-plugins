# @yesgo-dsh/brand

在 DeepSeek Harness 侧栏和首页显示自定义 Logo、品牌名和欢迎语。打开「设置 → 品牌配置」可预览、修改字号、上传图片或恢复默认。

## 从 yesgo-dsh-brand 切换

两个包使用相同的品牌槽位、路由和数据目录。请勿同时启用。新包有独立的 npm 名称，旧包不会自动升级到新包。

1. 先准备好新包和可回退的旧安装包，退出 DSH，备份当前 DSH 数据目录内的 `yesgo-brand/`（包含配置和自定义图片）。
2. 使用官方插件管理器卸载旧包，再安装新包。保持原来的 DSH 数据目录。首次安装可跳过卸载。
3. 重启后检查侧栏和首页，在「品牌配置」确认名称、欢迎语、字号和图片。修改并保存，重启检查是否保留。
4. 如需回退，先移除新包，再装回旧包。不要删除品牌数据。卸载全部品牌插件后，重启并检查官方品牌是否恢复。

## macOS 命令行

在当前插件源码目录执行，使用官方桌面版自带的 CLI。以下安装方式无需等待 npm 首发。

```bash
DSH="/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh"
# 仅在已安装旧包时执行下一行
"$DSH" plugin --profile desktop remove yesgo-dsh-brand
"$DSH" plugin --profile desktop add "link:$PWD"
```

本地链接安装后请保留源码目录。npm 首发成功后，可用以下命令代替本地链接安装。已装本地链接时先移除它。

```bash
"$DSH" plugin --profile desktop add @yesgo-dsh/brand
```

卸载组织包

```bash
"$DSH" plugin --profile desktop remove @yesgo-dsh/brand
```

## 开发与兼容性

使用 Node.js 24，在本目录运行 `npm test`。无外部运行依赖。声明的 DSH 版本范围为 `>=0.3.0-rc.1 <0.4.0`。

Cordis 补丁停用官方品牌位。侧栏行高和首页标题依赖 DSH 页面结构，升级后应重新检查首帧、显示、上传、保存、重启和卸载。插件不修改桌面外壳或原生图标。[技术说明](docs/DETAIL.md)
