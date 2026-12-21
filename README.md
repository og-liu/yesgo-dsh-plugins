# YesGo DSH 插件

面向官方 DeepSeek Harness 的插件源码。每个插件有自己的目录、测试、版本和 npm 发布记录。仓库根目录不发布。

| 插件 | npm 包名 | 功能 |
| --- | --- | --- |
| [品牌配置](plugins/brand/) | `@yesgo-dsh/brand` | 自定义侧栏、首页品牌和欢迎语 |
| [技能市场](plugins/skill-market/) | `@yesgo-dsh/skill-market` | 浏览受控目录、管理更新、导出源码 |
| [文档兔](plugins/doc-expert/) | `@yesgo-dsh/doc-expert` | 整理制度、操作手册和企业知识文档，交付 Markdown 文件 |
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

在「功能插件」选「编辑」，从指定版本创建独立副本。修改下载的源码后，在「我的插件」重新选择目录，核对变化并导出给负责人。关闭 DSH 前请下载保存。
