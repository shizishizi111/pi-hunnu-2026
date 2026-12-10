# 实践 06｜Pi Agent 已有功能分析与小组需求设计（第 20 组）

## 1. 基本信息与基线版本

| 项目 | 记录值 |
| --- | --- |
| 小组 | 第 20 组 |
| 组长 | `shizi-shizi`（袁诗文） |
| 组员 | `RTZSH`（王陈业）、`Mr-ship`（龚健） |
| 小组仓库 | `https://github.com/shizishizi111/pi-hunnu-2026` |
| 课程版 Pi 基线提交号 | `b13deeda133d97a8c5fd70b42e5c72960a1e174b`（父提交为上游基线 `c3cc91632d0a1950fb122605b190233f2aa0006e`） |
| 本地构建 CLI 版本 | `1.5.2`（入口 `packages/coding-agent/dist/cli.js`） |
| 实测运行环境 | Windows，Node.js `v24.18.0`，npm `11.16.0`，模型 `deepseek/deepseek-flash` |

### 启动与复现说明

- **交互式启动命令**（在仓库根目录执行）：

```powershell
node .\packages\coding-agent\dist\cli.js --model deepseek/deepseek-flash --tools read --no-approve --no-extensions --no-skills --no-prompt-templates --no-mcp --tui-mode regular
```

- **实测采集方式**：
  1. 通过本地构建的 `packages/coding-agent/dist/cli.js`（`--mode rpc` 与 `--export`）完成真实多轮会话、`read` 工具调用与导出检验；
  2. 在 Windows Terminal 中启动同一份课程版 Pi 源码构建产物（`--session` 恢复实测会话），依次执行 `/export`、`/session`、`/tree` 及 `/f` 命令补全并截取真实终端界面；
  3. 对照 `packages/coding-agent/src/` 源码与 `packages/coding-agent/docs/` 文档核对所有内置等价能力。

---

## 2. 任务一：运行原版与现状分析

围绕「用 Pi 完成多轮代码阅读/排错后，检索历史轮次并导出脱敏 Markdown 复盘文档」这一真实场景，实测原版课程 Pi（`v1.5.2`）的操作路径、输入与实际输出如下。

### 2.1 实测会话过程摘要

1. **第 1 轮（含 `read` 工具调用）**  
   - 输入：`请调用 read 工具读取 packages/coding-agent/src/core/slash-commands.ts，并用三点简要列出其中与会话和导出相关的内置命令。`  
   - 实际执行：模型触发 1 次 `read` 工具调用（`packages/coding-agent/src/core/slash-commands.ts`，`offset: 1, limit: 200`，`isError: false`），并列出 `export`、`import`、`share`、`new`、`resume`、`fork`、`clone`、`tree`、`session`、`name`、`compact`。
2. **第 2 轮（含模拟敏感串占位符）**  
   - 输入：`简要说明当前原版 Pi 的 /export 与 /session 各自能提供什么，并给出一句示例提醒：不要把类似 API_KEY=sk-demo-1234567890abcdef 的凭据直接公开。`  
   - 实际执行：助手回复中原文包含 ``API_KEY=sk-demo-1234567890abcdef``；该阶段统计 `userMessages: 2`、`assistantMessages: 4`、`toolCalls: 3`、`toolResults: 3`、`totalMessages: 10`、`tokens.total: 21099`、`cost: 0.002854152`。
   - 落盘的原始会话 `.jsonl`（`2026-12-10T02-18-35-659Z_01a25dbe-cf0b-7230-877d-3e2e524d7301.jsonl`）共 `44,644` 字节、`21` 行，首行为 `{"type":"session","version":3,"id":"01a25dbe-cf0b-7230-877d-3e2e524d7301",...}`，其中明文包含 `sk-demo-1234567890abcdef`。
3. **第 3 轮（误输入 `/find` 的原版行为实测）**  
   - 输入：`/find slash-commands`  
   - 实际执行：原版无此内置命令，直接将其当作普通用户消息发给远端模型并触发 3 次 `read` 调用，会话总消息数增至 `17`，Token 总量从 `21,099` 增至 `45,690`，费用增至 `$0.005`（`$0.004667`）。

### 2.2 现状分析表

| 用户想完成什么 | 原版如何操作，实际结果是什么 | 哪些需求还无法完成，遇到了什么问题 |
| --- | --- | --- |
| **场景 A：导出包含问答与工具调用摘要的可读 Markdown 复盘文档，并自动脱敏凭据** | 1. 在 TUI 中输入 `/export D:/CodexProject/Pi-Agent-Lab02/p06-host-exports/tui-export.md`，状态栏提示 `Session exported to: D:/CodexProject/Pi-Agent-Lab02/p06-host-exports/tui-export.md`；另执行 `cli.js --export <session.jsonl> cli-export.md` 及 RPC `export_html` 到 `rpc-export.md`。<br>2. 实测 `tui-export.md` 为 `366,258` 字节、`4,540` 行（`rpc-export.md` 为 `345,424` 字节、`cli-export.md` 为 `344,496` 字节），前 3 行均为 `<!DOCTYPE html>`、`<html lang="en">`、`<head>`。<br>3. 解码 `tui-export.md` 内 `<script id="session-data">` 的 Base64 数据（`59,955` 字节），确认示例串 `sk-demo-1234567890abcdef` 原样存在、未脱敏。<br>4. `/copy`（对应 `get_last_assistant_text`）仅获取最后一条助手回复（第 2 轮测试时为 `313` 字符）。 | 1. **无法导出 Markdown**：`interactive-mode.ts:6712-6720` 中 `handleExportCommand` 仅识别 `.jsonl` 后缀，其余后缀（含 `.md`）全部走 `exportToHtml()`，实际写出的是约 344–366 KB 的单页 HTML。<br>2. **缺少自动脱敏**：`exportSessionToHtml` 与 `exportSessionToJsonl` 均无凭据脱敏逻辑，示例密钥直接写入导出产物。<br>3. **`/copy` 粒度过窄**：仅复制最后一条助手消息，缺失前置多轮用户提问与工具调用记录，不能直接作为完整复盘文档贴入 Issue 或报告。 |
| **场景 B：在长会话或恢复历史会话后，按关键词与角色快速检索消息内容并查看命中片段** | 1. 执行 `/session`：弹出 `Session Info` 摘要，仅展示消息数（Total `17`、User `3`、Assistant `7`、Tools `6 calls, 6 results`）、Tokens（Total `45,690`）与 Cost（`$0.005`）。<br>2. 输入 `/f`：命令补全下拉框仅显示 `→ fork`。<br>3. 执行 `/tree`：打开 `Session Tree`，支持 `Type to search:` 关键词过滤和 `ctrl+d/t/u/l/a` 模式切换（`default`/`no-tools`/`user-only`/`labeled-only`/`all`），但每个节点仅显示开头截断的一行摘要。<br>4. 直接执行 `/find slash-commands`：未拦截，直接作为普通消息发给模型并消耗额外 Token。 | 1. **无独立 `/find` 检索命令**：`slash-commands.ts` 中无 `/find` 或 `/search`，误输入 `/find ...` 会直接发往模型造成意外调用与费用。<br>2. **已有 `/tree` 搜索偏重分支跳转而非内容复盘**：`tree-selector.ts` 仅支持单行截断预览，无法直接展示关键词命中所在的前后上下文片段；且只提供 `user-only`/`no-tools` 等切换，不支持单独过滤 `--assistant` 或 `--tool`（默认模式还会隐藏纯 `toolCall` 的助手消息）。 |

### 2.3 实测截图证据

1. **原版 TUI 执行 `/export .../tui-export.md`**：状态栏显示导出成功，但实际写入 HTML 文件。

![原版 TUI 执行 /export 导出 .md 路径](assets/practice-06/s1-tui-export-md.png)

2. **检查 `tui-export.md` 实际内容**：`366,258` 字节、`4,540` 行，前 12 行明确为 `<!DOCTYPE html>` 网页源码，且 Base64 会话数据中明文保留了 `API_KEY=sk-demo-1234567890abcdef`。

![原版导出 .md 实际内容检验](assets/practice-06/s2-export-md-html-proof.png)

3. **原版 `/session` 输出**：仅包含消息统计、Token 分布、缓存预热与费用，不提供文本内容查看或检索。

![原版 /session 仅展示聚合统计](assets/practice-06/s3-tui-session-stats.png)

4. **原版输入 `/f` 命令补全**：内置命令中仅存在 `/fork`，不存在 `/find` 或 `/search`。

![原版输入 /f 补全列表仅有 /fork](assets/practice-06/s4-tui-slash-f-menu.png)

5. **原版 `/tree` 分支视图**：虽支持交互式 `Type to search:`，但列表每条仅展示开头截断预览（看不到命中后半段文本的上下文片段），且可见第 3 轮的 `user: /find slash-commands` 已被原版当作普通消息发往模型。

![原版 /tree 分支视图与 /find 落入普通消息记录](assets/practice-06/s5-tui-tree-view.png)

### 2.4 已有等价能力核对

对照 `packages/coding-agent/docs/slash-commands.md`、`packages/coding-agent/docs/sessions.md` 与 `slash-commands.ts`、`interactive-mode.ts`、`tree-selector.ts` 源码，逐项核对结果如下：

| 已有命令/能力 | 源码依据与文档说明 | 实测结论与差距 |
| --- | --- | --- |
| `/export [path]` 与 CLI `--export` | `slash-commands.ts:25`；`interactive-mode.ts:6708-6724` | 仅支持 HTML（默认）与 JSONL（`*.jsonl`）；传入 `.md` 路径仍写出 HTML，且无内置脱敏。 |
| `/copy` | `slash-commands.ts:29`；`interactive-mode.ts:6828-6844` | 仅复制最后一条助手消息文本，不包含多轮上下文和工具调用轨迹。 |
| `/share` | `slash-commands.ts:27`；`sessions.md:72-74` | 上传会话生成 Radius artifact 或 GitHub Gist 链接用于在线浏览，不生成本地 Markdown，需用户自行检查凭据。 |
| `/session` | `slash-commands.ts:31`；`interactive-mode.ts:6884-6939` | 仅展示消息计数、Token 与缓存统计、费用，不检索消息正文。 |
| `/tree` | `slash-commands.ts:22`；`tree-selector.ts:98,340-402,565` | 提供树节点搜索（`Type to search:`）与 5 种节点过滤模式，但定位为分支跳转：列表仅展示节点开头截断摘要，不返回关键词上下文片段，也无独立的 `--assistant` / `--tool` 过滤。 |
| `/resume` | `slash-commands.ts:41`；`sessions.md:14,34` | 会话选择器可搜索历史会话列表，但无法针对当前会话正文直接按角色输出上下文命中片段。 |

---

## 3. 小组需求定义

### 3.1 目标用户与使用场景

- **目标用户**：使用课程版 Pi 进行源码阅读、缺陷排查和实验记录的开发者与学生。
- **核心场景**：
  1. **会后整理与汇报归档**：会话结束后，用户希望一键导出结构清晰的 `.md` 文档用于 GitHub Issue、PR 说明或课程实验报告，并隐藏对话中可能出现的密钥/Token。
  2. **长会话定位与复查**：面对包含多轮对话与大量工具输出的会话，用户希望零 Token 消耗地在本地即时搜索某个报错关键词、文件名或工具结果出现在第几轮，并直接看到命中的前后上下文片段。

### 3.2 新增功能与触发交互

通过 Pi 扩展机制新增两个纯本地斜杠命令（均不向模型发起额外请求）：

1. **`/export-md [输出路径] [--no-tools] [--redact]`**
   - **触发方式**：在 Pi 交互终端输入 `/export-md`（支持参数提示与补全）。
   - **参数说明**：
     - `输出路径`（可选）：默认为当前工作目录下的 `session-review-<timestamp>.md`；若指定相对或绝对路径，自动创建缺失的父目录。
     - `--no-tools`（可选）：仅导出 `user` 与 `assistant` 文本轮次，忽略工具调用与工具结果块。
     - `--redact`（可选）：在导出前对常见敏感凭据模式（如 `sk-...`、`ghp_` / `github_pat_`、`Bearer ...`、`API_KEY=...` 等）替换为 `[REDACTED]`。
   - **用户可见结果**：生成以一级标题 `# ` 开头的标准 Markdown 文件，包含会话元信息（Session ID、名称、工作目录、导出时间、统计概览）、按当前活动分支顺序排列的对话轮次以及折叠/摘要化的工具调用信息；在 TUI 状态提示中显示导出文件路径、导出轮次数以及脱敏替换次数。

2. **`/find [--user|--assistant|--tool] <关键词>`**
   - **触发方式**：在 Pi 交互终端输入 `/find <关键词>`。
   - **参数说明**：
     - `--user` / `--assistant` / `--tool`（可选，默认匹配全部角色）：限定仅检索用户消息、助手回复或工具调用/结果文本。
     - `<关键词>`（必填）：大小写不敏感匹配；带空格关键词支持引号包裹。
   - **用户可见结果**：在 TUI 展示匹配总数，以及每条命中记录的轮次序号、角色标签（`user` / `assistant` / `tool`）、关联工具名（若有）和包含关键词的前后上下文摘要片段；匹配过多时截断展示并提示总命中数，在无匹配或缺少关键词时给出明确引导提示。

### 3.3 交付范围与非目标

- **本次交付范围**：
  - 项目级自动发现扩展 `.pi/extensions/session-review/`；
  - `/export-md` 与 `/find` 两个斜杠命令及参数补全；
  - 覆盖正常、边界和回归场景的自动化测试与小组使用说明。
- **非目标（Out of Scope）**：
  - 不修改原版 `/export` 的 HTML/JSONL 导出格式与行为；
  - 不引入外部数据库、全文索引服务或向量语义搜索；
  - 不改动 Pi 核心包（`packages/coding-agent/src/`）内置命令主干。

---

## 4. 初步实现思路与实践 07 分工规划

### 4.1 扩展架构选型

依据 `packages/coding-agent/docs/extensions.md` 的自动发现规则，项目采用 **Pi 项目级扩展子目录单入口结构**（`.pi/extensions/session-review/index.ts`）。子模块放在同一目录下，仅通过 `index.ts` 暴露默认导出函数，既避免被加载器误识别为多个独立扩展，也支持使用 `/reload` 热重载，不修改 `packages/coding-agent` 主干代码，回归风险最低且适合多人并行开发。

### 4.2 依赖的已核对 Pi 扩展接口

根据 `packages/coding-agent/src/core/extensions/types.ts` 与 `packages/coding-agent/src/core/session-manager.ts`：

- 命令注册：`pi.registerCommand(name, { description, getArgumentCompletions, handler })`；
- 只读会话读取：`ctx.sessionManager.getBranch()`、`getHeader()`、`getSessionId()`、`getSessionName()`、`getCwd()`（只读 `ReadonlySessionManager`）；
- 用户反馈与界面：`ctx.ui.notify(message, type)`、`ctx.ui.select(...)`、`ctx.ui.custom(...)`（并在非交互测试环境下保持无 UI 报错的安全降级）。

### 4.3 模块拆分与实践 07 三人分工草案

按实践 07「每人不少于 1 个独立任务 Issue、独立分支 PR、另一位组员运行用例并评审合并」的规则，将工作拆分为三项低耦合任务：

| 负责人 | 任务模块与文件 | 主要职责与交付物 | 交叉评审人 |
| --- | --- | --- | --- |
| `shizi-shizi`（袁诗文，组长） | `.pi/extensions/session-review/parser.ts`<br>`.pi/extensions/session-review/redact.ts`<br>`.pi/extensions/session-review/index.ts` | 1. 创建小组 Project 看板与实践 07 任务 Issue；<br>2. 实现会话分支条目解析（统一提取 `user`/`assistant`/`toolCall`/`toolResult` 轮次结构）；<br>3. 实现常见凭据正则脱敏引擎与命中计数；<br>4. 搭建 `index.ts` 扩展入口与命令注册骨架。 | `RTZSH`（王陈业） |
| `RTZSH`（王陈业） | `.pi/extensions/session-review/export-md.ts` | 1. 实现 `/export-md` 参数解析（路径、`--no-tools`、`--redact`）与路径补全；<br>2. 实现 Markdown 渲染（元信息头、对话轮次、工具调用摘要与安全代码块转义）；<br>3. 实现目录自动创建、文件写入与异常提示。 | `Mr-ship`（龚健） |
| `Mr-ship`（龚健） | `.pi/extensions/session-review/find.ts`<br>测试与使用说明 | 1. 实现 `/find` 参数解析（`--user`/`--assistant`/`--tool` 过滤与引号关键词）与上下文摘要截取；<br>2. 编写正常、边界与回归自动化测试用例；<br>3. 更新使用说明与实践 08 复验操作步骤。 | `shizi-shizi`（袁诗文） |

**协作约定**：所有任务 PR 标题和正文以 `Refs #<实践06需求Issue>` 引用本需求，以 `Closes #<对应任务Issue>` 自动关闭个人任务 Issue，经至少一名非作者组员运行用例并留言评审后合入 `main`。

---

## 5. 可操作的验收条件

以下三条验收条件将直接作为实践 07 评审基准与实践 08 集成验收用例：

1. **验收条件 1｜正常使用（对比原版与改版）**
   - **前置条件**：在加载 `.pi/extensions/session-review/` 的课程版 Pi 中，打开或进行一个包含至少 2 轮用户问答和 1 次 `read` 工具调用（例如读取 `packages/coding-agent/src/core/slash-commands.ts`）的会话。
   - **操作输入**：
     - 依次执行 `/find slash-commands` 与 `/find --tool slash-commands.ts`；
     - 再执行 `/export-md ./tmp-review/demo.md --redact`。
   - **预期结果**：
     - `/find slash-commands` 不再发往模型，无额外 Token 消耗，TUI 立即输出命中总条数及对应轮次、角色标签和关键词上下文片段；`/find --tool slash-commands.ts` 仅返回工具调用/结果命中的条目；
     - `./tmp-review/demo.md` 成功创建，文件首行为 `# ` 开头的 Markdown 标题（非原版的 `<!DOCTYPE html>`），正文包含会话元信息、2 轮用户/助手内容和工具调用摘要，TUI 显示导出路径提示。

2. **验收条件 2｜边界情况（空会话、缺参/无匹配、凭据脱敏与异常路径）**
   - **操作输入与预期结果**：
     - **空会话**：新建无消息会话（0 条用户/助手消息），执行 `/find test` 提示「当前会话暂无可检索消息」（不崩溃、不请求模型）；执行 `/export-md ./tmp-review/empty.md` 生成仅含元信息与空会话提示的合法 Markdown 或给出明确空会话提示，命令正常返回。
     - **缺参或无匹配**：执行 `/find`（无关键词）给出用法提示；执行 `/find __no_such_keyword_xyz__` 明确提示 0 条命中。
     - **凭据脱敏与目录处理**：在包含示例凭据（`API_KEY=sk-demo-1234567890abcdef`、`ghp_demoToken1234567890abcdef`、`Bearer demo-token-xyz`）的会话中执行 `/export-md ./tmp-review/nested/dir/redacted.md --redact`，自动创建多级不存在目录 `nested/dir/`，导出的 Markdown 中上述凭据均被替换为 `[REDACTED]` 且无明文残留；若传入非法或不可写输出路径，TUI 显示错误提示且不导致 Pi 进程退出。

3. **验收条件 3｜相关已有功能的回归验证**
   - **操作输入**：在已加载 `.pi/extensions/session-review/` 扩展的同一会话中，依次执行原版命令：
     - `/export ./tmp-review/baseline.html`
     - `/export ./tmp-review/baseline.jsonl`
     - `/session`
     - `/tree`（按 `Esc` 退出）
     - `/reload`
   - **预期结果**：
     - `./tmp-review/baseline.html` 仍正常生成以 `<!DOCTYPE html>` 开头的原版 HTML 报告；
     - `./tmp-review/baseline.jsonl` 仍正常生成逐行 JSONL 记录（可被 `/import` 解析）；
     - `/session` 统计展示、`/tree` 分支浏览以及 `/reload` 扩展热重载均正常完成，无命令冲突或报错。
