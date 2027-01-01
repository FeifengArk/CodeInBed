# CodeInBed v1.3

Use Codex on your Windows PC from a phone browser over a trusted LAN or an optional Tailscale private network. An independent companion for Cockpit Tools users.

电脑跑任务，手机看进度。手机浏览器可以接续 Windows 电脑上的 Codex 对话，切换工作区和模型，查看命令输出并发起新任务。在家使用局域网无需额外安装。外出时可以选择 Tailscale 私网，手机和电脑都需要安装并连接。

**[下载 Windows 版和源码](https://github.com/FeifengArk/CodeInBed/releases/latest)** · [使用说明](使用说明.md) · [启用手机连接](使用说明.md#启用手机连接) · [免责声明](DISCLAIMER.md) · [安全与隐私](SECURITY.md) · [更新记录](CHANGELOG.md) · [许可证](LICENSE)

CodeInBed 可供 Cockpit Tools 用户搭配使用，独立运行，无需安装 Cockpit Tools。两个项目之间没有直接的账号或配置同步。CodeInBed 独立开发，未获 OpenAI 或 Cockpit Tools 官方背书。项目使用了 AI 辅助开发。

> **运行前请阅读[免责声明](DISCLAIMER.md)。** 首次安装仅电脑可用。配对后手机能读取对话、命令输出和项目路径，也能消耗额度并发起会修改文件的任务。局域网 HTTP 未加密，请只在可信家庭网络使用。远程模式依赖 Tailscale 加密，禁止公网转发。模型和插件可能向外部服务发送数据，操作重要项目之前请先备份。

## 快速开始

**Windows x64 用户双击安装 EXE 即可打开本机网页。** 程序自带 Node.js 和网页依赖，首次启动自动创建桌面图标。要使用模型，仍须自行安装并登录 [Codex CLI](https://developers.openai.com/codex/cli/)。未检测到 CLI 时可在网页「设置」中指定路径。

项目不提供账号、模型额度或访问中转。请先确认服务在所在地可用，遵守当地法律和服务条款。中国大陆未列入 [OpenAI 公布的 ChatGPT 和 API 支持地区](https://help.openai.com/en/articles/7947663-chatgpt-and-openai-api-supported-countries-and-territories)。打开本机网页不代表可以使用对应的在线服务。

| 拿到的文件 | 首次使用 |
| --- | --- |
| `CodeInBed-v1.3-setup.exe` | 双击后自动解压并在默认浏览器打开网页。要选择目录，按住 Shift 双击。 |
| `CodeInBed-v1.3-windows.zip` | 全部解压到可写目录，再双击里面的 `CodeInBed.exe`。 |
| `CodeInBed-v1.3-source.zip` 或源码仓库 | 安装 [Node.js](https://nodejs.org/en/download) 22 或更高版本的最新安全更新，在项目目录运行 `npm.cmd ci --ignore-scripts`，再双击「启动CodeInBed.cmd」。 |

发布的 CodeInBed EXE 未签名，请仅从可信渠道下载并核对 SHA-256。要恢复桌面图标，双击项目里的「创建桌面快捷方式.cmd」。详见[安装和桌面图标](使用说明.md#安装和桌面图标)。

### 连接手机

1. 打开电脑端的「手机配对」页。默认仅电脑可用，选择需要的入口即可开启，无需输入命令。
2. **在家**，点「局域网」，选择可信的家庭 Wi-Fi 或以太网，点「开启局域网」。**外出**，先在两端安装并登录 [Tailscale](https://tailscale.com/download)，加入同一个可信私网，再点「远程访问」和「开启远程」。
3. 手机扫描所选入口的二维码。两个入口可同时使用，各自配对。入口和端口以电脑为准，默认端口为 `47831`。切换网络或地址后点「重新检测」。
4. 只想关闭某个入口，在对应页签点「关闭」。全部停用可双击 **停止CodeInBed.cmd**。关闭浏览器后服务仍在运行。

遇到「仅本机可用」或手机无法打开时，请看[连接排查](使用说明.md#启用手机连接)。旧版用户请先停止旧服务，再从 [GitHub Releases](https://github.com/FeifengArk/CodeInBed/releases) 下载 v1.3。此后可以在电脑设置里查看更新记录，选择下载安装版或便携版。

## 功能

- 在电脑网页版启动任务，手机可直接补充文字。桌面客户端仍打开的对话可直接继续。在运行中点「立即引导」可尝试改变当前任务的方向，点「排队发送」则等本轮结束。桌面引导依赖 Windows 辅助功能，可能切换电脑窗口，未成功时消息可能仍会排队。确认前请核对电脑端权限，退出网页或解除配对不会取消已提交的消息。
- 锁屏、切换网络或回到前台后自动重连并核对进度。电脑记住手机后，浏览器默认在本机保留最近 12 条对话的草稿和插件选择，最长 7 天。可在手机设置中关闭[恢复草稿和阅读位置](使用说明.md#跨设备接续)。
- Android 用户也可以使用[独立客户端](android/README.md)。应用与浏览器分别保存配对记录，在同一入口重新配对会替换旧授权。
- 旧对话被其他客户端占用时，保留本页草稿和插件，可重试原对话或分叉后确认发送。
- 电脑页面默认检查 GitHub 正式版，支持关闭自动检查。下载由用户决定，程序不会自动执行安装包。
- 启动时检测 Codex CLI，电脑设置里可[手动指定程序路径](使用说明.md#检测和设置-codex-路径)并验证版本。
- [修改 Codex 项目名称并核对任务进度](使用说明.md#项目改名与核对进度)。第一次打开项目时自动检查，改名保留原文件夹位置。
- 按工作区浏览对话，搜索任务，筛选进行中、置顶、未读、归档和回收站。
- 在已有项目里新建对话，通过自绘菜单选择模型、推理强度和本机可用的插件或技能。
- 展开执行记录，查看命令、输出、退出码和 Codex 提供的思考摘要。离开后完成的任务会标为未读。
- 针对手机调整界面大小，自动避开刘海、灵动岛和底部手势条。竖屏可以设置最小顶部留白。
- 暂停和接续网页任务，分叉对话，复制指定任务链接或恢复归档。
- 使用一次性配对码或电脑确认新设备，设置启动页面、端口和回车行为。

本项目通过本机 [Codex App Server](https://developers.openai.com/codex/app-server/) 的标准输入输出工作，使用了实验性接口。CLI 版本变化可能影响兼容性。网页只能停止自己发起的任务，桌面端正在运行的任务可查看进度、引导或排队，停止或审批需要回到发起端。

## 开发与测试

| 路径 | 用途 |
| --- | --- |
| `public/` | 对话页、手机连接页、设置和样式 |
| `android/` | Android 客户端源码、构建说明和地址校验测试 |
| `codex-path.mjs`、`bridge.mjs`、`tasks.mjs`、`activity.mjs` | Codex 接口、工作区、插件目录、执行记录与任务状态 |
| `server.mjs`、`access.mjs` | 网页服务、实时事件与设备配对 |
| `manage.mjs`、`network.mjs`、`network-port.ps1` | 服务启停、端口选择和已有防火墙规则的端口同步 |
| `test/` | 任务、端口、配对、前端与发布检查 |
| `scripts/` | 源码包文件清单及打包脚本 |

| 命令 | 用途 |
| --- | --- |
| `npm.cmd test` | 独立测试，无需登录 Codex，不读取真实会话。 |
| `node server.mjs --local` | 前台启动，仅监听本机，即使已配置手机地址也不开放局域网。请先停止同一目录的其他实例。 |
| `npm.cmd run test:live` | 另开终端检查已运行的服务，读取本机模型、项目和会话列表，不发送任务。仅本机模式会跳过局域网检查。 |
| `npm.cmd run package:source` | 按[文件清单](scripts/source-files.json)在 `dist/` 生成源码 ZIP 和 SHA-256 校验文件。Git 跟踪文件需与清单一致，修改需先审阅并暂存。 |
| `npm.cmd run package:windows` | 需要 .NET Framework 4.8 和有 OpenJS Foundation 有效签名的 Windows x64 Node.js 22+，原版 LICENSE 须在 node.exe 旁。检查清单，按锁文件独立安装依赖，在 `dist/` 生成便携 ZIP、自解压 EXE 和校验文件。 |
| `npm.cmd run test:windows` | 两种打包命令都完成后运行。在隔离目录验证 EXE 的解压、启动和复用、图标、源码 ZIP、依赖许可与 SHA-256，不替换真实桌面快捷方式。 |

请勿直接压缩整个工作目录。`.runtime/` 含设备配对记录和本机设置，`.scratch/` 可能含测试截图或调试数据。提交前检查 `git diff --cached`，不要上传二维码、凭据、日志、个人工作区或聊天截图。

## 许可

CodeInBed 的原创部分采用 [MIT + NO ANTHROPIC License（MITNA-1.0）](LICENSE)。许可文本来自 [Learnmore-smart/mitna](https://github.com/Learnmore-smart/mitna)。

第三方依赖沿用各自的许可证，详见[第三方声明](THIRD_PARTY_NOTICES.md)和[锁文件](package-lock.json)。生成配对二维码的直接依赖 [qrcode](https://github.com/soldair/node-qrcode) 使用 MIT 许可。Codex CLI 需单独安装。
