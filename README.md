# MAXResearch

English | [简体中文](README.zh-CN.md)

MAXResearch turns a research paper into chapters and cards on a canvas, on your Mac or Windows PC, in the order of its argument. You read the cards beside the original pages, add your own notes, and ask AI about what you do not understand.

![The guide that opens on first launch](screenshot-en.png)

**The interface is in Chinese only for now.** The guide that opens on first launch is in English unless your computer is in Chinese, and explains the Chinese buttons. Papers are expected to be in English: cards keep the original text and the technical terms in English, and what AI writes is in Chinese.

## What it does

- **Import** a paper from an arXiv link, an arXiv ID, a DOI or a PDF. Scanned PDFs without text cannot be read yet.
- **Three views** of the same paper: a tree, nested boxes, and the original pages beside the cards. You choose how much text the cards show.
- **Mark and write.** Highlight and underline with colours that stand for claims, methods, evidence and doubts. Add notes, and link cards by hand or let AI suggest links.
- **Ask AI** about a few words, a card or the whole paper. The chat can also edit the canvas, and you can undo what it changed.
- **Interactive demos** that AI makes for a formula or an idea.
- **Dictionary** of the words, terms and symbols you meet, across all your papers.
- **Relation graph** of your papers, the papers they cite and the concepts they share, with a list of what to read next.
- **Export** to an offline web page or a PDF. PDF export uses Chrome or Edge if you have one, otherwise the print dialog.
- **Trash and backups.** Deleted documents stay for 30 days. The app backs up once a day.

## What you need

- A Mac with Apple silicon, or a PC with 64-bit Windows 10 or 11. Intel Macs and Linux are not supported.
- Node.js 24 (checked with 24.21.0) and npm.
- For the AI features, one of:
  - [Claude Code](https://code.claude.com/docs/en/setup) or [Codex](https://developers.openai.com/codex/cli), installed and signed in with your own account. The Antigravity CLI is supported too.
  - An OpenRouter account, or an API key from Anthropic, OpenAI, Google Gemini or DeepSeek.

AI use counts towards your own plan or bill. Whether your plan may be used this way is set by the provider's terms, so please check them. Reading, notes, marks and your own links work without AI.

## Build the Mac app

```bash
npm ci
npm run desktop:app
```

The app is written to `release/mac-arm64/MAXResearch.app`. Drag it into Applications. It is signed for the Mac that built it only.

If your shell sets `NODE_ENV=production`, use `npm ci --include=dev`.

## Build the Windows app

```bash
npm ci
npm run desktop:win
```

The installer is written to `release/MAXResearch-Setup-<version>-x64.exe`. Open it on a PC with 64-bit Windows 10 or 11 and follow the steps.

On Windows:

- The installer is not signed. If SmartScreen shows a warning about an unknown publisher, choose **More info**, then **Run anyway**.
- Antigravity takes only short prompts on Windows, so use Claude Code, Codex, OpenRouter or an API key to import papers.

## Develop

```bash
npm ci
npm run dev
```

Open http://localhost:5174. The local server listens on 127.0.0.1:3030.

```bash
npm run typecheck
npm test
npm run build
```

## Where your data is

| | Folder |
|---|---|
| Mac app | `~/Library/Application Support/MaxResearch` |
| Windows app | `%APPDATA%\MaxResearch` |
| `npm run dev` | `data/` in this repository, or the folder in `MAXRESEARCH_DATA_DIR` |

The Mac app keeps its daily backups in iCloud Drive when iCloud Drive is on, otherwise in the data folder. The Windows app keeps them in the data folder. `npm run dev` never writes to iCloud Drive.

## Privacy

- There is no MAXResearch server or account. Your library is stored on your computer.
- When you use AI, including when you import a paper, text from your papers, cards and questions goes to the provider you use. Pictures and documents you attach to a message are sent as well.
- API keys are saved unencrypted in `model-config.json` in the data folder, readable only by your macOS user. On Windows the file has no protection beyond that of your user folder. They are not included in backups.
- Papers are downloaded from arXiv. Details of papers and citations are looked up at arXiv, Semantic Scholar and Crossref.

## Licence

Copyright (C) 2026 Max

MAXResearch is free software under the GNU Affero General Public License, version 3 only (AGPL-3.0-only). It comes without any warranty. See [LICENSE](LICENSE).

MAXResearch is an independent project. It is not affiliated with or endorsed by arXiv, Anthropic, OpenAI or any other provider named here. Its sister app for lectures is [MAXLecture](https://github.com/yitong0322/MAXLecture).
