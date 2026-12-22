# YesGo DSH 插件

面向官方 DeepSeek Harness 的插件源码。每个插件有自己的目录、测试、版本和 npm 发布记录。仓库根目录不发布。

| 插件 | npm 包名 | 功能 |
| --- | --- | --- |
| [品牌配置](plugins/brand/) | `@yesgo-dsh/brand` | 自定义侧栏、首页品牌和欢迎语 |
| [技能市场](plugins/skill-market/) | `@yesgo-dsh/skill-market` | 浏览受控目录、管理更新、导出源码 |
| [文档兔](plugins/doc-expert/) | `@yesgo-dsh/doc-expert` | 整理制度、操作手册和企业知识文档，交付 Markdown 文件 |
| [开发兔](plugins/dev-rabbit/) | `@yesgo-dsh/dev-rabbit` | 在独立对话中修改技能市场的插件副本，确认版本并准备交付 |
| [知识文档](plugins/knowledge-doc/) | `@yesgo-dsh/knowledge-doc` | 管理企业资料，支持文档兔入库、按岗位和功能授权引用 |

## 开发与交付

所有 `@yesgo-dsh/*` 插件在官方 DSH 插件管理器中使用同一图标。复制 `plugins/brand/assets/default-logo.png` 到新包同一路径，同时设置顶层 `icon` 和 `exports["./icon"]` 为 `./assets/default-logo.png`，将 `assets/default-logo.png` 加入 `files`。根目录测试检查入口、打包清单与图片字节。

使用 Node.js 24 和 npm。当前品牌插件无需安装依赖。在仓库根目录运行以下命令。

```bash
npm test
npm pack --ignore-scripts --workspace=@yesgo-dsh/brand
```

也可以从 GitHub Actions 成功的检查记录下载 `brand`，解压后得到独立源码 `brand-source.zip`、安装包 `brand.tgz` 和校验文件 `SHA256SUMS`。源码 ZIP 解压后可在 `brand/` 内直接运行 `npm test`。再次交付时请注明基于哪个提交和版本，以及改动与测试结果。仅提交源码、资源、文档和测试，排除本机配置与凭据。

## 发布

普通推送和拉取请求只检查和打包。负责人审核通过并为目标 npm 包配置 GitHub Actions 可信发布后，在 `main` 手动运行 [publish.yml](.github/workflows/publish.yml)，选择插件并填写对应版本号。发布任务校验构建产物，再把指定包发布到 npm。新增插件时同步扩充工作流中的允许列表、打包和校验步骤。

安装方法、换包注意事项及兼容性见各插件文档。公共 DSH 业务插件发布到 npm 正式版后由 [catalog.yml](.github/workflows/catalog.yml) 更新市场索引。手动发布由定时任务补齐。

## 技能市场

[查看官方 DSH 插件列表图标](plugins/skill-market/docs/plugins.png) · [查看「我的插件」开发副本](plugins/skill-market/docs/mine.png)

安装并启用技能市场和开发兔后，可以用对话开发插件。

- 从零开始，在「我的插件」点「新建插件」，填入名称，选填想法，点「创建并开始开发」。也可以先保存草稿，稍后点「开始开发」。
- 修改现有插件，在市场卡片点「编辑」复制最新版。如有更新，先更新再复制。在「我的插件」点「开始编辑」。

回到对应卡片点「继续开发」或「继续编辑」可接着聊。完成后点「导出」，将源码压缩包交给负责人审核和测试。
