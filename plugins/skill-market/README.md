# YesGo 技能市场

`@yesgo-dsh/skill-market` 是独立 DSH 插件，位于 YesGo 单仓的 `plugins/skill-market`。0.1.0 是体验版，内置标明「演示清单」的品牌配置示例。使用官方插件管理器查询、安装、升级和卸载，所有写操作都需要用户确认。

## 在 DSH 桌面端安装

打开「插件」的添加入口，按 npm 包名安装 `@yesgo-dsh/skill-market@0.1.0`，启用后按提示重启，点击侧栏「技能市场」。使用 DSH 0.3.0-rc.3 验证。该版本的「功能插件」展示品牌配置。无需单独克隆源码。检查更新只读，确认安装、更新或卸载会真实修改当前配置。不要同时启用两个品牌插件。

[查看演示截图](https://github.com/og-liu/yesgo-dsh-plugins/blob/6f5f9876217d5148f22971ffd766fb1c27ad61a4/plugins/skill-market/docs/market.png)

## 本地试用

在本插件目录使用 Node.js 24 和 npm。构建依赖由本目录的锁文件管理。

```bash
npm ci --workspaces=false --ignore-scripts
npm test
npm run build:demo
```

演示清单包含真实的品牌插件，**确认操作会修改当前 DSH 配置**。建议在独立测试环境试用。用官方插件管理器添加当前目录，或退出 DSH 后用 macOS 桌面 CLI 进行链接安装。

```bash
DSH="/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh"
"$DSH" plugin --profile desktop add "link:$PWD"
```

重启后从侧栏进入「技能市场」。链接安装期间请保留该目录和构建文件。退出 DSH 后执行以下命令卸载市场本身。

```bash
"$DSH" plugin --profile desktop remove @yesgo-dsh/skill-market
```

`npm run build` 使用正式清单，初始为空。两个构建命令都写入 dist/client.js，切换后请重启。执行 `npm pack --workspaces=false` 时 prepack 会重新构建。仅 0.1.0 体验包使用演示清单，后续版本默认使用正式清单。

## 使用范围

- 数字员工、功能插件和数据底座共用受控清单。当前默认打开功能插件。支持搜索、分类、状态筛选、每页 12 项、详情、跳转官方管理器、按项或勾选批量更新。岗位运行和数据连接配置留给各自插件。
- 检查更新只读。新增数量以页面上一次读取为比较基准。检查受官方管理器的版本列表、兼容性与访问权限限制。来源待核实、本地链接和冲突项不自动处理。旧包 yesgo-dsh-brand 和组织包不能同时启用，换包前请备份品牌数据。
- 「我的插件」显示当前配置中的本地 YesGo 链接，也可选择本机插件源码目录，检查文件清单，填写基础版本、改动及测试结果，导出带 yesgo-delivery.json 的 ZIP。选择的内容只在本次页面会话中保留，修改后重新选择目录。移出列表不会删除本机文件。源码查看固定到指定提交，当前需自行在本机编辑，尚无在线编辑和试运行沙箱。
- ZIP 最多 300 个文件、8 MB。仅收录常用源码和资源，排除点文件、node_modules 和部分敏感文件名。导出前检查遗漏和内容中的凭据，接收方另行审核。工具不会执行所选代码或上传源码。

## 清单和测试

正式数据在 catalog.json，演示样例在 test/demo.json。schema 为 1。每项指定完整包名、kind（staff、plugin、data）、标题、说明、分类、获批稳定版本 version、历史版本 history。commit 和 directory 指向该版本在本仓库的源码，conflicts 标识不可共存的包。下架应保留原记录并设 withdrawn 为 true，便于已安装用户管理。

可在正式文件顶层配置由负责人控制的 HTTPS 地址 remote，须允许 DSH 客户端读取。远端失败时保留上次界面记录并阻止写操作。当前未连接线上目录。清单维护、来源审批和发布流水线由维护者负责，市场不会自动收录整个 npm 组织，也不会把 npm 最新版本直接当作更新目标。

在隔离配置验证以下场景。

1. 演示清单下已装品牌插件 0.1.3。检查更新，关闭弹窗后版本不变。再次检查并确认更新，核对 0.1.4。卸载、重装后对照官方详情。
2. 将品牌插件改为本地链接。确认显示「本地副本」，更新数为零。「我的插件」选择源码目录后可以导出 ZIP。
3. 使用正式构建，确认不存在演示条目。网络或管理器错误时不应显示虚假的成功结果。

已在 DSH 0.3.0-rc.3 的 Web 界面及隔离 CLI 环境验证，原生桌面仍需回归。
