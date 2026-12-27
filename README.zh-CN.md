# MAXResearch

[English](README.md) | 简体中文

MAXResearch 是一个支持 Mac 和 Windows 的应用，把英文论文按论证的顺序整理成画布上的章节和卡片。你可以对着原文读卡片、写自己的笔记，不懂的地方直接问 AI。

![第一次打开时的引导](screenshot-zh.png)

## 能做什么

- **导入论文**：粘贴 arXiv 链接、编号或 DOI，也可以拖进 PDF。没有文字的扫描版 PDF 暂时读不了。
- **三种看法**：树状图、嵌套框，以及原文和卡片左右对照。卡片显示多少文字由你选。
- **记号和笔记**：高亮和下划线的颜色分别代表主张、方法、证据和存疑；可以写笔记，卡片之间可以自己连线，也可以让 AI 找联系。
- **问 AI**：可以问几个字、一张卡片或整篇论文。右边的对话也能直接改画布，改了可以撤销。
- **互动演示**：让 AI 把公式或概念做成可以操作的演示。
- **词典**：收集你在所有论文里遇到的生词、术语和符号。
- **关系图谱**：看你读过的论文、它们引用的论文和共同的概念，并列出接下来读什么。
- **导出**：存成离线网页或 PDF。导出 PDF 时用电脑上的 Chrome 或 Edge，没有就用打印对话框。
- **回收站和备份**：删掉的文档保留 30 天，应用每天备份一次。

界面目前只有中文。卡片保留英文原文和专业术语，AI 写的内容是中文。

## 需要什么

- Apple 芯片的 Mac，或者 64 位 Windows 10 / 11 电脑。不支持 Intel Mac 和 Linux。
- Node.js 24（用 24.21.0 验证过）和 npm。
- AI 功能需要下面其中一样：
  - 装好并用你自己的账号登录的 [Claude Code](https://code.claude.com/docs/en/setup) 或 [Codex](https://developers.openai.com/codex/cli)，也支持 Antigravity CLI。
  - OpenRouter 账号，或 Anthropic、OpenAI、Google Gemini、DeepSeek 的 API Key。

AI 用量算在你自己的套餐或账单里。你的套餐能不能这样用，以服务商的条款为准，请自行确认。读卡片、写笔记、做记号和自己连线不需要 AI。

## 打包 Mac 应用

```bash
npm ci
npm run desktop:app
```

应用会生成在 `release/mac-arm64/MAXResearch.app`，把它拖进「应用程序」。它的签名只供打包它的这台 Mac 使用。

如果你的终端设了 `NODE_ENV=production`，请改用 `npm ci --include=dev`。

## 打包 Windows 应用

```bash
npm ci
npm run desktop:win
```

安装包会生成在 `release/MAXResearch-Setup-<版本号>-x64.exe`，在 64 位 Windows 10 或 11 电脑上打开它，按提示安装。

在 Windows 上：

- 安装包没有签名。如果 SmartScreen 提示发布者未知，点「更多信息」，再点「仍要运行」。
- Antigravity 在 Windows 上只能处理很短的内容，导入论文请用 Claude Code、Codex、OpenRouter 或 API Key。

## 开发

```bash
npm ci
npm run dev
```

打开 http://localhost:5174 。本机服务监听 127.0.0.1:3030。

```bash
npm run typecheck
npm test
npm run build
```

## 数据存在哪里

| | 文件夹 |
|---|---|
| Mac 应用 | `~/Library/Application Support/MaxResearch` |
| Windows 应用 | `%APPDATA%\MaxResearch` |
| `npm run dev` | 本仓库里的 `data/`，或 `MAXRESEARCH_DATA_DIR` 指定的文件夹 |

Mac 应用的每日备份在 iCloud 云盘开着时存到 iCloud 云盘，否则存在数据文件夹里。Windows 应用存在数据文件夹里。`npm run dev` 不会写入 iCloud 云盘。

## 隐私

- MAXResearch 没有自己的服务器，也没有账号。你的资料存在你的电脑上。
- 使用 AI 时（包括导入论文），论文、卡片和问题里的文字会发给你所用的服务商。你在消息里附上的图片和文档也会发过去。
- API Key 不加密，存在数据文件夹的 `model-config.json` 里，只有你的 macOS 用户能读；在 Windows 上，除了用户文件夹本身的权限，没有别的保护。备份里不含 API Key。
- 论文从 arXiv 下载。论文和引用的信息会到 arXiv、Semantic Scholar 和 Crossref 查询。

## 许可证

Copyright (C) 2026 Max

MAXResearch 是自由软件，按 GNU Affero 通用公共许可证第 3 版（AGPL-3.0-only）发布，不提供任何担保。全文见 [LICENSE](LICENSE)。

MAXResearch 是独立项目，与 arXiv、Anthropic、OpenAI 以及文中提到的其他服务商没有隶属或背书关系。姊妹应用 [MAXLecture](https://github.com/yitong0322/MAXLecture) 用来读课件。
