# CodeInBed 免责声明与使用边界

**运行前请了解以下行为。** 如果你无权让手机访问这台电脑、无法确认网络可信，或不接受下述数据处理方式，请勿启用手机连接。只想检查代码时，可下载源码 ZIP，无需运行安装程序。

## 安装和控制权限

- 双击 Windows 安装 EXE 会立即解压至当前用户目录、创建桌面图标、检测本机 Codex CLI、启动本机网页服务并打开浏览器。按住 Shift 双击可选择其他目录。发布包自带 Node.js，CodeInBed 自身的可执行文件未做数字签名。仅从可信来源下载并核对 SHA-256。
- 默认仅监听本机。本机访问无需配对，本机其他用户或进程也可能访问。只有明确选择网卡后才启用局域网。配对后的手机能读取对话、路径和执行输出，选择模型与插件，发起可能修改文件、运行命令和消耗额度的任务。请使用普通用户权限，操作前备份，执行后检查结果。
- 手机向电脑端占用的原对话排队发送时，Codex 使用原对话的模型、权限和审批设置，可能比网页任务拥有更多权限。关闭网页、解除配对或停止服务不会自动撤回已经交给 Codex 的内容。
- 使用「立即引导」时，程序会先将文字提交到原生队列，再尝试通过 Windows 辅助功能操作 Codex 的「引导」按钮。它可能切换电脑当前显示的对话。若无法引导，消息仍可能在下一轮执行，请先核对队列再决定是否撤回。
- 局域网连接使用未加密的 HTTP。配对码无法防范网络窃听和篡改。请勿在公共、访客或不受信任的网络上使用，切勿开启公网转发、反向代理或公开隧道。不得用本项目未授权访问设备、获取数据或协助违法活动。
- 远程入口需自行安装并配置 Tailscale，默认关闭。浏览器仍使用 HTTP，传输保护依赖 Tailscale 私网。请核实两端设备、访问权限和当地服务规则，避免将工作区交给未授权设备。连接可能使用中继，无法保证直连、延迟或可用性。
- 电脑页面默认向 GitHub 查询本项目的公开发行信息，可在设置关闭。GitHub 会收到连接所需的 IP 和请求信息。不上传本机对话、配对码或项目文件用于检查更新。下载和安装均由用户选择。安装包未签名，运行前请核对来源与 SHA-256，保存草稿并备份重要数据。

## 数据和第三方服务

- CodeInBed 独立开发，与 OpenAI、Cockpit Tools 及其维护者无官方隶属、赞助或背书关系。产品名称仅用于说明用途。使用 CodeInBed 无需安装 Cockpit Tools。本项目不提供账号、模型、额度、代理或绕过服务限制的功能。
- 项目维护者不通过程序收集对话或使用统计。电脑保存设备凭据摘要、设置、部分任务状态和日志。浏览器保存配对 Cookie 和显示偏好。电脑记住手机时，手机浏览器默认保存草稿、插件选择和阅读位置，并在标签页中暂存最近对话，可在手机设置中关闭恢复。Codex、模型服务及插件可按各自配置处理提示、代码、工具输出和文件内容，数据可能传至境外。请核实适用法律、所在地可用性、单位政策、第三方条款和数据授权，避免提交密钥、未经授权的个人信息及保密资料。
- 关闭浏览器不会停止服务。需要撤销访问时，在电脑设置里解除配对，等待或停止任务，再停止服务。卸载前核对目录，备份需要的数据，删除对应版本的文件夹和快捷方式，并清除站点数据。此操作不会删除独立的 Codex 数据或第三方服务持有的记录。详见[安全与隐私](SECURITY.md)。

## 责任范围

在法律允许的范围内，软件按现状提供。维护者不保证第三方服务持续可用、模型输出准确、所有命令安全或软件始终无缺陷。请独立核验生成内容、文件变更和费用，重要操作保留可恢复的备份。

**本说明不排除或限制依法不得排除或限制的权利与责任，包括造成人身损害的责任，以及因故意或重大过失造成对方财产损失的责任。** 本说明不替代法律规定的告知、同意、安全维护或其他义务。项目原创部分的授权范围以 [LICENSE](LICENSE) 为准，第三方组件保留[各自许可](THIRD_PARTY_NOTICES.md)。

## English notice

CodeInBed is an independent project. It is not affiliated with or endorsed by OpenAI or Cockpit Tools. Cockpit Tools is optional. CodeInBed provides no accounts, model access, proxy or means to bypass service restrictions.

Running the unsigned Windows installer immediately extracts the app and its bundled Node.js runtime, creates a desktop shortcut, checks for the local Codex CLI, starts a local server and opens your browser. Verify the download and its checksum first. For a source-only review, download the source ZIP.

Local access requires no pairing. LAN access is opt-in and uses **unencrypted HTTP**. A paired browser can read conversations and command output, run tasks, change files and incur charges. Use only authorized devices and workspaces on a trusted private network. Never expose the service to the public internet. Review changes and maintain backups.

Optional remote access requires Tailscale on both devices and relies on its encrypted network. Restrict access to authorized devices. Do not use public forwarding or Funnel. The PC page checks GitHub Releases by default. GitHub receives ordinary connection metadata. You can disable automatic checks in settings. Updates are downloaded only on request and never executed automatically. Verify the source and SHA-256 before running the unsigned installer.

The app stores settings, pairing data and logs locally. Codex, models and plugins may send content to external services, including across borders. Check permissions, regional availability and third-party terms before use. Revoke pairing and stop the service on the PC when finished. Closing the browser does not stop the service.

The software is provided as is to the extent permitted by law. No provision excludes mandatory rights or liability that cannot lawfully be limited, including liability for personal injury or property damage caused intentionally or through gross negligence. See [LICENSE](LICENSE) and [third-party notices](THIRD_PARTY_NOTICES.md).
