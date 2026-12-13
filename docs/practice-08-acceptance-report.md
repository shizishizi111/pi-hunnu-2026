# 实践 08｜集成验收与演示报告（第 20 组）

本文记录第 20 组对「会话复盘与检索扩展（`.pi/extensions/session-review/`）」的集成复验过程与实测结果，对应需求 Issue [#1](https://github.com/shizishizi111/pi-hunnu-2026/issues/1) 及实现 PR [#5](https://github.com/shizishizi111/pi-hunnu-2026/pull/5)、[#6](https://github.com/shizishizi111/pi-hunnu-2026/pull/6)、[#7](https://github.com/shizishizi111/pi-hunnu-2026/pull/7)。

## 1. 固定版本与环境信息

| 项目 | 记录值 |
| --- | --- |
| 小组 | 第 20 组（组长 `shizi-shizi` 袁诗文，组员 `rtzsh` 王陈业、`Mr-ship` 龚健） |
| 小组仓库 | https://github.com/shizishizi111/pi-hunnu-2026 |
| 小组 Project 看板 | https://github.com/orgs/shizishizi111/projects/1 |
| 需求基准 Issue | [#1](https://github.com/shizishizi111/pi-hunnu-2026/issues/1)（[docs/practice-06-feature-proposal.md](./practice-06-feature-proposal.md)） |
| 课程版 Pi 基线提交 | `b13deeda133d97a8c5fd70b42e5c72960a1e174b`（CLI `v1.5.2`，父提交为上游基线 `c3cc91632d0a1950fb122605b190233f2aa0006e`） |
| 代码复验提交 | `fd699a0c40c4ec45c394008b5588705621476072`（交付固定 Tag：[`v1.0-practice08`](https://github.com/shizishizi111/pi-hunnu-2026/tree/v1.0-practice08)） |
| 交叉复验说明 | 实践 07 已完成三方交叉评审（`rtzsh` 王陈业复测 PR #5，`shizi-shizi` 袁诗文复测 PR #6，`Mr-ship` 龚健复测 PR #7）；实践 08 由非 `/find` 与 `/export-md` 命令主要实现者的 `shizi-shizi`（袁诗文）在全新检出目录按说明重跑全套验收并保留运行证据 |
| 复验环境 | Windows 11，Node.js `v24.18.0`，npm `11.16.0`，全新检出目录 `p08-fresh-checkout` |

## 2. 全新检出与运行说明

完整步骤见 [docs/practice-08-acceptance-guide.md](./practice-08-acceptance-guide.md) 与 [.pi/extensions/session-review/README.md](../.pi/extensions/session-review/README.md)，简要复现命令如下：

```powershell
git clone --branch main --single-branch https://github.com/shizishizi111/pi-hunnu-2026.git p08-fresh-checkout
cd p08-fresh-checkout
git rev-parse HEAD

npm install
npm run build
# 注：若外部 models.dev 无法访问，可用仓库现有模型数据执行 npm run build:offline

node --test .pi/extensions/session-review/__tests__/*.test.ts
npx tsc --ignoreConfig --noEmit --target ES2022 --module nodenext --moduleResolution nodenext --strict --skipLibCheck --allowImportingTsExtensions .pi/extensions/session-review/index.ts .pi/extensions/session-review/__tests__/core.test.ts .pi/extensions/session-review/__tests__/export-md.test.ts .pi/extensions/session-review/__tests__/find.test.ts .pi/extensions/session-review/__tests__/integration.test.ts

# 原版对照（禁用项目扩展）
node .\packages\coding-agent\dist\cli.js --model deepseek/deepseek-flash --tools read --no-approve --no-extensions --no-skills --no-prompt-templates --no-mcp

# 小组版（--approve 自动加载 .pi/extensions/session-review/index.ts）
node .\packages\coding-agent\dist\cli.js --approve --model deepseek/deepseek-flash --tools read --no-skills --no-prompt-templates --no-mcp
```

注：本次在全新检出目录执行 `npm run build` 时，`@earendil-works/pi-ai` 拉取远端 `models.dev` 出现 TLS `ECONNRESET`，随后补齐现有 `packages/ai/src/providers/data` 模型数据并运行 `npm run build:offline` 完成全部构建（产出 CLI `v1.5.2`）。

## 3. 三类验收用例实测对比

原版基线实测数据引自 [docs/practice-06-feature-proposal.md](./practice-06-feature-proposal.md)（提交 `b13deeda13`）；小组版数据来自全新检出目录（提交 `fd699a0c4`）的实机 TUI 截屏与端到端脚本复测。

| 用例类型 | 测试操作与输入 | 原版实际结果（`b13deeda13`） | 小组版实际结果（`fd699a0c4`） | 判定 |
| --- | --- | --- | --- | --- |
| **正常使用** | 1. 在含多轮对话、`read` 调用与占位凭据（`API_KEY=sk-demo-1234567890abcdef` 等）的会话中执行 `/find slash-commands` 与 `/find --tool slash-commands.ts`。<br>2. 执行 `/export-md <path> --redact`（对照原版 `/export *.md`）。 | 1. `/find slash-commands` 被当成普通文本发给模型，触发 3 次 `read` 调用，总 Token 从 `21,099` 升至 `45,690`。<br>2. `/export *.md` 生成 `366,258` 字节（`4,540` 行）HTML 文件，首行为 `<!DOCTYPE html>`，且内嵌 JSON 中明文保留 `sk-demo-1234567890abcdef`。 | 1. TUI 中 `/find slash-commands` 本地即时返回 `8 条记录（9 处出现）`，标注 `[Turn N \| role]` 与 `【slash-commands】` 上下文，底部用量保持 `↑8.0k ↓1.7k R36k ... $0.005`（零 Token 消耗）；脚本中 `/find --tool slash-commands.ts` 仅返回 2 条工具条目，总 Token 保持 `560 -> 560`。<br>2. TUI 执行 `/export-md .../tui-demo.md --redact` 写出 `12,982` 字节（`409` 行）Markdown，首行为 `# Session Review: 01a25dbe-cf0b-7230-877d-3e2e524d7301`（`Turns: 3`、`Items: 19`、`Redactions: 2 (kv-secret)`），检查 `containsDemoSecret: False`、`contains[REDACTED]: True`；脚本用例 `demo.md` 写出 `1,290` 字节 Markdown 并脱敏 `5` 处（`sk-demo-*`、`ghp_*`、`Bearer *` 均替换为 `[REDACTED]`）。 | 通过 |
| **边界情况** | 1. 空会话运行 `/find test` 与 `/export-md`。<br>2. 缺参 `/find`、未知选项 `/find --unknown test`、无匹配 `/find __no_such_keyword_xyz__`。<br>3. 不存在的多级路径 `nested/dir/redacted.md --redact`。 | 无 `/find` 与 `/export-md` 命令。 | 1. TUI 空会话运行 `/find test` 输出 `Warning: /find: 当前会话暂无可检索消息（0 turns）。`；脚本空会话运行 `/export-md` 输出警告 `当前会话暂无可导出消息 (0 items)` 且不写空文件。<br>2. 缺参与未知选项返回用法提示，无匹配提示 `0 条命中，已扫描 7 条条目`，均不触发模型请求。<br>3. `nested/dir/redacted.md --redact` 自动创建多级目录并脱敏 `5` 处凭据。 | 通过 |
| **回归验证** | 在已加载 `session-review` 扩展的环境中重跑原版 `/export`（`.html` / `.jsonl`）、`/session`、`/tree`、`session.reload()` 及全部自动化测试。 | 原版 HTML/JSONL 导出、`/session`、`/tree` 正常。 | 1. 原版 `exportToHtml` 首行为 `<!DOCTYPE html>`，JSONL 可被 `SessionManager.open` 重开且读取 `7` 条分支条目，`/tree` 正常，`reload()` 后 `review-status`、`export-md`、`find` 三个扩展命令保持注册。<br>2. `node --test` 全套 **26/26 通过**（`fail 0`），`npx tsc --strict` 退出码 `0`，端到端复验脚本 **10/10 通过**。 | 通过 |

## 4. 实机运行与测试截图

1. 正常使用：TUI 中执行 `/find slash-commands`，本地直接返回 8 条记录与上下文定位，不触发模型请求：

   ![p08-s1b-normal-find](./assets/practice-08/p08-s1b-normal-find.png)

2. 正常使用：TUI 中执行 `/export-md .../tui-demo.md --redact`，提示导出 3 turns / 19 items 并脱敏 2 处：

   ![p08-s1-normal-find-and-export-md](./assets/practice-08/p08-s1-normal-find-and-export-md.png)

3. 导出产物核验：对应提交 `fd699a0c40c4ec45c394008b5588705621476072`，导出文件为标准 Markdown（`12,982` 字节 / `409` 行），无示例凭据明文残留（与实践 06 原版导出 HTML 的对比见 `docs/assets/practice-06/s4.png`）：

   ![p08-s2-exported-md-and-redaction](./assets/practice-08/p08-s2-exported-md-and-redaction.png)

4. 边界情况：新建空会话下执行 `/find test`，安全提示 `Warning: /find: 当前会话暂无可检索消息（0 turns）。`：

   ![p08-s3-boundary-cases](./assets/practice-08/p08-s3-boundary-cases.png)

5. 自动化测试与回归验证：全新检出目录中 `node --test` 全量 `26/26` 通过，三类用例复验脚本 `10/10` 通过：

   ![p08-s4-regression-and-tests](./assets/practice-08/p08-s4-regression-and-tests.png)
