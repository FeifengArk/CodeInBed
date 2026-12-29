# CodeInBed v1.0

Use Codex on your Windows PC from your phone’s browser over a trusted LAN. An independent companion for Cockpit Tools users. No mobile app required.

电脑跑任务，手机看进度。在同一个可信局域网内，用手机浏览器就能接续 Windows 电脑上的 Codex 对话，切换工作区和模型，查看命令输出并发起新任务。

**[下载 Windows 版和源码](https://github.com/FeifengArk/CodeInBed/releases/latest)** · [使用说明](使用说明.md) · [启用手机连接](使用说明.md#启用手机连接) · [免责声明](DISCLAIMER.md) · [安全与隐私](SECURITY.md) · [更新记录](CHANGELOG.md) · [许可证](LICENSE)

CodeInBed 可供 Cockpit Tools 用户搭配使用，独立运行，无需安装 Cockpit Tools。两个项目之间没有直接的账号或配置同步。CodeInBed 独立开发，未获 OpenAI 或 Cockpit Tools 官方背书。项目使用了 AI 辅助开发，原创部分按 [MITNA-1.0](LICENSE) 公开源码，含使用主体限制。

> **运行前请阅读[免责声明](DISCLAIMER.md)。** 首次安装仅电脑可用。配对后手机能读取对话、命令输出和项目路径，也能消耗额度并发起会修改文件的任务。HTTP 未加密，请只在可信家庭网络使用，禁止公网转发。模型和插件可能向外部服务发送数据，操作重要项目之前请先备份。

## 快速开始

**Windows x64 用户双击安装 EXE 即可打开本机网页。** 程序自带 Node.js 和网页依赖，首次启动自动创建桌面图标。要使用模型，仍须自行安装并登录 [Codex CLI](https://developers.openai.com/codex/cli/)。未检测到 CLI 时可在网页「设置」中指定路径。

项目不提供账号、模型额度或访问中转。请先确认服务在所在地可用，遵守当地法律和服务条款。中国大陆未列入 [OpenAI 公布的 ChatGPT 和 API 支持地区](https://help.openai.com/en/articles/7947663-chatgpt-and-openai-api-supported-countries-and-territories)。打开本机网页不代表可以使用对应的在线服务。

| 拿到的文件 | 首次使用 |
| --- | --- |
| `CodeInBed-v1.0-setup.exe` | 双击后自动解压并在默认浏览器打开网页。要选择目录，按住 Shift 双击。 |
| `CodeInBed-v1.0-windows.zip` | 全部解压到可写目录，再双击里面的 `CodeInBed.exe`。 |
| `CodeInBed-v1.0-source.zip` 或源码仓库 | 安装 [Node.js](https://nodejs.org/en/download) 22 或更高版本的最新安全更新，在项目目录运行 `npm.cmd ci --ignore-scripts`，再双击「启动CodeInBed.cmd」。 |

发布的 CodeInBed EXE 未签名，请仅从可信渠道下载并核对 SHA-256。要恢复桌面图标，双击项目里的「创建桌面快捷方式.cmd」。详见[安装和桌面图标](使用说明.md#安装和桌面图标)。

要连接手机，右键桌面图标，选择「打开文件所在的位置」。在该目录的 PowerShell 运行下面的命令。源码版将 `.\bin\node.exe` 换成 `node`。

```powershell
.\bin\node.exe manage.mjs lan
```

1. 核对网卡名，停止当前服务，再复制终端列出的家庭网卡配置命令并运行。只在电脑上使用可跳过这一步。
2. 双击桌面上的 CodeInBed。电脑可直接点「进入对话」。手机连接同一个家庭网络后，用相机扫描启动页二维码。
3. 首选端口为 `47831`，以启动页显示为准。使用完毕后可双击 **停止CodeInBed.cmd**。关闭浏览器不会停止服务。

目前支持子网掩码为 `255.255.255.0` 的私网 IPv4 网卡。更换网络或 IP 后先停止服务，再重新配置。要关闭手机访问，停服后运行 `.\bin\node.exe manage.mjs lan off`。遇到无法连接或需要调整防火墙时，参见[启用手机连接](使用说明.md#启用手机连接)。

## 功能

- 启动时检测 Codex CLI，电脑设置里可[手动指定程序路径](使用说明.md#检测和设置-codex-路径)并验证版本。
- [修改 Codex 项目名称并核对任务进度](使用说明.md#项目改名与核对进度)。第一次打开项目时自动检查，改名保留原文件夹位置。
- 按工作区浏览对话，搜索任务，筛选进行中、置顶、未读、归档和回收站。
- 在已有项目里新建对话，通过自绘菜单选择模型、推理强度和本机可用的插件或技能。
- 展开执行记录，查看命令、输出、退出码和 Codex 提供的思考摘要。离开后完成的任务会标为未读。
- 针对手机调整界面大小，自动避开刘海、灵动岛和底部手势条。竖屏可以设置最小顶部留白。
- 暂停和接续网页任务，分叉对话，复制指定任务链接或恢复归档。
- 使用一次性配对码或电脑确认新设备，设置启动页面、端口和回车行为。

本项目通过本机 [Codex App Server](https://developers.openai.com/codex/app-server/) 的标准输入输出工作，使用了实验性接口。CLI 版本变化可能影响兼容性。网页只能停止自己发起的任务，桌面端正在运行的任务可查看进度。

## 开发与测试

| 路径 | 用途 |
| --- | --- |
| `public/` | 对话页、手机连接页、设置和样式 |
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

CodeInBed 的原创部分采用 [MIT + NO ANTHROPIC License（MITNA-1.0）](LICENSE)，标识为 `LicenseRef-MITNA-1.0`。文本来自 [Learnmore-smart/mitna](https://github.com/Learnmore-smart/mitna)。许可文件保留项目更名前的版权署名 Bedside Codex contributors。

协议排除 Anthropic 及其定义的关联方，也限制通过 Claude、Claude Code、Anthropic API 等途径处理本项目。修改或再分发前，请阅读 [LICENSE](LICENSE) 中的适用范围、声明保留和下游传递要求。由于存在主体限制，本项目属于源码可用许可，不符合 [OSI 开源定义第 5 条](https://opensource.org/osd)。

第三方依赖沿用各自的许可证，详见[第三方声明](THIRD_PARTY_NOTICES.md)和[锁文件](package-lock.json)。生成配对二维码的直接依赖 [qrcode](https://github.com/soldair/node-qrcode) 使用 MIT 许可。Codex CLI 需单独安装。
