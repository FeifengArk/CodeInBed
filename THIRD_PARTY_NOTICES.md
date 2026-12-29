# 第三方依赖与许可

本项目的源码包不包含 `node_modules/`、Node.js 或 Codex CLI。安装时，`npm ci` 按 [package-lock.json](package-lock.json) 获取下列依赖。各依赖保留原有许可，完整声明见安装后对应的 `node_modules/<包名>/` 目录。

Windows x64 自解压 EXE 和便携 ZIP 另含未修改的 OpenJS Foundation 签名版 Node.js 及下表依赖。Node.js 与所包含组件的完整版权和许可声明位于 `bin/LICENSE`，可在安装目录运行 `.\bin\node.exe --version` 查看版本。各依赖的原许可文件随发行包保留。MITNA-1.0 只适用于 CodeInBed 原创部分，不改变第三方组件已有的授权。两个 Windows 包均不附带 Codex CLI、账号或访问额度。

项目直接使用 `qrcode` 在本机生成配对二维码，其余为间接依赖。更新锁文件时请同步核对本表。

| 依赖 | 许可 | 包内许可文件 | 版权声明 |
| --- | --- | --- | --- |
| `ansi-regex@5.0.1` | MIT | `license` | `Copyright (c) Sindre Sorhus <sindresorhus@gmail.com> (sindresorhus.com)` |
| `ansi-styles@4.3.0` | MIT | `license` | `Copyright (c) Sindre Sorhus <sindresorhus@gmail.com> (sindresorhus.com)` |
| `camelcase@5.3.1` | MIT | `license` | `Copyright (c) Sindre Sorhus <sindresorhus@gmail.com> (sindresorhus.com)` |
| `cliui@6.0.0` | ISC | `LICENSE.txt` | `Copyright (c) 2015, Contributors` |
| `color-convert@2.0.1` | MIT | `LICENSE` | `Copyright (c) 2011-2016 Heather Arthur <fayearthur@gmail.com>` |
| `color-name@1.1.4` | MIT | `LICENSE` | `Copyright (c) 2015 Dmitry Ivanov` |
| `decamelize@1.2.0` | MIT | `license` | `Copyright (c) Sindre Sorhus <sindresorhus@gmail.com> (sindresorhus.com)` |
| `dijkstrajs@1.0.3` | MIT | `LICENSE.md` | `Copyright (C) 2008 Wyatt Baldwin <self@wyattbaldwin.com> All rights reserved` |
| `emoji-regex@8.0.0` | MIT | `LICENSE-MIT.txt` | `Copyright Mathias Bynens <https://mathiasbynens.be/>` |
| `find-up@4.1.0` | MIT | `license` | `Copyright (c) Sindre Sorhus <sindresorhus@gmail.com> (sindresorhus.com)` |
| `get-caller-file@2.0.5` | ISC | `LICENSE.md` | `Copyright 2018 Stefan Penner` |
| `is-fullwidth-code-point@3.0.0` | MIT | `license` | `Copyright (c) Sindre Sorhus <sindresorhus@gmail.com> (sindresorhus.com)` |
| `locate-path@5.0.0` | MIT | `license` | `Copyright (c) Sindre Sorhus <sindresorhus@gmail.com> (sindresorhus.com)` |
| `p-limit@2.3.0` | MIT | `license` | `Copyright (c) Sindre Sorhus <sindresorhus@gmail.com> (sindresorhus.com)` |
| `p-locate@4.1.0` | MIT | `license` | `Copyright (c) Sindre Sorhus <sindresorhus@gmail.com> (sindresorhus.com)` |
| `p-try@2.2.0` | MIT | `license` | `Copyright (c) Sindre Sorhus <sindresorhus@gmail.com> (sindresorhus.com)` |
| `path-exists@4.0.0` | MIT | `license` | `Copyright (c) Sindre Sorhus <sindresorhus@gmail.com> (sindresorhus.com)` |
| `pngjs@5.0.0` | MIT | `LICENSE` | `pngjs2 original work Copyright (c) 2015 Luke Page & Original Contributors`<br>`pngjs derived work Copyright (c) 2012 Kuba Niegowski` |
| `qrcode@1.5.4` | MIT | `license` | `Copyright (c) 2012 Ryan Day` |
| `require-directory@2.1.1` | MIT | `LICENSE` | `Copyright (c) 2011 Troy Goode <troygoode@gmail.com>` |
| `require-main-filename@2.0.0` | ISC | `LICENSE.txt` | `Copyright (c) 2016, Contributors` |
| `set-blocking@2.0.0` | ISC | `LICENSE.txt` | `Copyright (c) 2016, Contributors` |
| `string-width@4.2.3` | MIT | `license` | `Copyright (c) Sindre Sorhus <sindresorhus@gmail.com> (sindresorhus.com)` |
| `strip-ansi@6.0.1` | MIT | `license` | `Copyright (c) Sindre Sorhus <sindresorhus@gmail.com> (sindresorhus.com)` |
| `which-module@2.0.1` | ISC | `LICENSE` | `Copyright (c) 2016, Contributors` |
| `wrap-ansi@6.2.0` | MIT | `license` | `Copyright (c) Sindre Sorhus <sindresorhus@gmail.com> (sindresorhus.com)` |
| `y18n@4.0.3` | ISC | `LICENSE` | `Copyright (c) 2015, Contributors` |
| `yargs@15.4.1` | MIT | `LICENSE` | `Copyright 2010 James Halliday (mail@substack.net); Modified work Copyright 2014 Contributors (ben@npmjs.com)` |
| `yargs-parser@18.1.3` | ISC | `LICENSE.txt` | `Copyright (c) 2016, Contributors` |

## 上游代码说明

- `qrcode/lib/core/qrcode.js` 中的 QRCode for JavaScript 使用 MIT 许可。Copyright (c) 2009 Kazuhiko Arase. Copyright (c) 2011 Ryan Day.
- `dijkstrajs` 的路径查找函数改编自 Dijkstar Python 项目，保留 Wyatt Baldwin 的 MIT 许可声明。
- `yargs/build/lib/levenshtein.js` 保留 Andrei Mackenzie 的 MIT 许可声明。Copyright (c) 2011 Andrei Mackenzie.
- `pngjs/browser.js` 包含来自 narwhal.js 的代码，随包保留声明。`Copyright (c) 2009 Thomas Robinson <280north.com>`

## MIT

~~~text
Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
~~~

## ISC

~~~text
Permission to use, copy, modify, and/or distribute this software
for any purpose with or without fee is hereby granted, provided
that the above copyright notice and this permission notice
appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES
OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE
LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES
OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS,
WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION,
ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
~~~
