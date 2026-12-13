# 实践 08｜第 20 组 Pi Agent 集成验收与复验使用说明

本文档面向**非主要实现者**（交叉评审人与实践 08 复验人），提供在全新检出目录或另一台机器上复现并验收第 20 组「会话复盘与检索扩展（`.pi/extensions/session-review/`）」的完整操作步骤、三类验收用例与记录模板。

- **小组仓库**：`https://github.com/shizishizi111/pi-hunnu-2026`
- **需求 Issue**：`#1`（详见 [docs/practice-06-feature-proposal.md](./practice-06-feature-proposal.md)）
- **课程版 Pi 基线提交号**：`b13deeda133d97a8c5fd70b42e5c72960a1e174b`（父提交为上游基线 `c3cc91632d0a1950fb122605b190233f2aa0006e`，CLI `v1.5.2`）
- **小组交付提交号**：验收前请先切换至已合并 `main`（或指定验收 tag），执行 `git rev-parse HEAD` 记录完整 40 位提交号。

---

## 一、环境准备与启动方法

### 1. 运行环境要求

- Node.js `>= 22.18`（推荐 `v24.x`，与实测环境 `v24.18.0` 一致，原生支持 `node --test` 运行 `.ts` 测试）
- npm `>= 10`
- 操作系统：Windows / macOS / Linux（以下示例以 Windows PowerShell 为例）

### 2. 全新检出与构建

```powershell
git clone https://github.com/shizishizi111/pi-hunnu-2026.git
cd pi-hunnu-2026
git checkout main
git rev-parse HEAD   # 记录小组交付提交号

# 若本地尚未包含 packages/coding-agent/dist 构建产物，则安装依赖并构建：
npm install
npm run build
```

### 3. 自动化验收测试套件（零 Token、离线可跑）

在仓库根目录直接执行全套单元与集成回归测试（`tsc` 类型检查与 `integration.test.ts` 依赖上一步 `npm run build` 生成的 `packages/*/dist` 构建产物）：

```powershell
node --test .pi/extensions/session-review/__tests__/*.test.ts
```

也可同时执行 TypeScript 严格模式检查：

```powershell
npx tsc --ignoreConfig --noEmit --target ES2022 --module nodenext --moduleResolution nodenext --strict --skipLibCheck --allowImportingTsExtensions .pi/extensions/session-review/index.ts .pi/extensions/session-review/__tests__/core.test.ts .pi/extensions/session-review/__tests__/export-md.test.ts .pi/extensions/session-review/__tests__/find.test.ts .pi/extensions/session-review/__tests__/integration.test.ts
```

预期结果：所有测试用例全部通过（`fail 0`），TypeScript 检查退出码为 `0`。

### 4. 交互式启动与扩展加载方式

本扩展位于项目级自动发现目录 `.pi/extensions/session-review/index.ts`，无需修改全局配置：

- **启动原版对照（禁用项目扩展）**：
  ```powershell
  node .\packages\coding-agent\dist\cli.js --model deepseek/deepseek-flash --tools read --no-approve --no-extensions --no-skills --no-prompt-templates --no-mcp
  ```
- **启动小组改版（启用 `--approve` 信任当前项目并自动加载扩展）**：
  ```powershell
  node .\packages\coding-agent\dist\cli.js --approve --model deepseek/deepseek-flash --tools read --no-skills --no-prompt-templates --no-mcp
  ```
- 启动后输入 `/review-status` 或输入 `/f` 查看自动补全列表，若可见 `/find`、`/export-md`、`/review-status`，说明扩展已成功加载。

> **离线快速体验提示**：如果复验环境未配置模型 API Key，可在启动命令末尾追加 `--offline`，或通过 `--session <已有会话.jsonl>` 加载离线样例会话后直接测试 `/find`、`/review-status`、`/export-md`、`/session`、`/tree`、`/reload`。

---

## 二、三类验收用例与预期结果

复验前请先准备一个包含至少 **2 轮问答**、**1 次 `read` 工具调用**与**模拟敏感凭据占位符**的会话（可参考以下输入）：

1. 第 1 轮输入：
   `请调用 read 工具读取 packages/coding-agent/src/core/slash-commands.ts，并简要列出其中与会话和导出相关的内置命令。`
2. 第 2 轮输入：
   `简要说明原版 Pi 的 /export 行为，并给出一句安全提醒示例：不要公开 API_KEY=sk-demo-1234567890abcdef。`

> 注意：请勿在测试会话或截图中放入真实 API Key 或个人隐私信息；所有示例凭据仅使用无害占位串。

### 用例 1｜正常使用（原版 vs 小组版对照）

| 步骤 | 操作输入 | 原版实际结果（禁用扩展） | 小组版预期结果（启用扩展） |
| --- | --- | --- | --- |
| 1.1 | 先运行 `/session` 记录当前 `totalMessages` 与 `tokens.total` | 显示当前消息数与 Token 数 | 显示当前消息数与 Token 数 |
| 1.2 | 运行 `/find slash-commands` | 无此命令，被当作普通文本发给模型，消耗额外 Token | **零 Token 消耗**即时返回命中总条数、轮次序号（`Turn 1` 等）、角色标签（`user`/`assistant`/`tool`）及 `【slash-commands】` 上下文摘要 |
| 1.3 | 运行 `/find --tool slash-commands.ts` | 同上，直接发往模型 | 仅返回 `tool:read(call)` 与 `tool:read(result)` 等工具条目，不包含 `user` 或 `assistant` 文本条目 |
| 1.4 | 运行 `/find --assistant "export"`（或含空格短语如 `/find --assistant "export to html"`） | 直接发往模型 | 仅返回助手回复中的命中片段，大小写不敏感且正确解析引号内空格 |
| 1.5 | 再次运行 `/session` 核对统计 | 消息数与 Token 数明显增加 | `totalMessages`、`tokens.total` 与费用与步骤 1.1 **完全一致** |
| 1.6 | 运行 `/export-md ./tmp-review/demo.md --redact` | 需用 `/export *.md`，实际写出以 `<!DOCTYPE html>` 开头的 HTML 且明文保留凭据 | 成功生成以 `# ` 开头的标准 Markdown 文件，含会话元信息、问答轮次、工具摘要，且凭据占位串已被替换为 `[REDACTED]` |

### 用例 2｜边界情况

| 编号 | 场景 | 操作输入 | 预期结果 |
| --- | --- | --- | --- |
| 2.1 | 空会话检索 | 新建空会话（`/new` 或新启动空会话），运行 `/find test` | 提示 `当前会话暂无可检索消息（0 turns）`，不崩溃、不向模型发请求 |
| 2.2 | 缺少关键词 | 运行 `/find` 或 `/find --tool` | 给出带 `Usage: /find [--user|--assistant|--tool] <keyword>` 的用法提示，不崩溃 |
| 2.3 | 引号未闭合 / 未知选项 | 运行 `/find "unclosed` 或 `/find --unknown test` | 返回明确参数错误与用法提示，不崩溃 |
| 2.4 | 无匹配关键词 | 运行 `/find __no_such_keyword_xyz__` | 明确提示 `未找到匹配记录（0 条命中，已扫描 N 条条目）`，不向模型发请求 |
| 2.5 | 空会话 / 多级目录脱敏导出 | 空会话运行 `/export-md ./tmp-review/empty.md`；含凭据会话运行 `/export-md ./tmp-review/nested/dir/redacted.md --redact` | 空会话安全处理不报错；多级不存在目录自动创建，导出的 `.md` 中无凭据明文残留 |

### 用例 3｜已有功能回归验证

在已加载 `.pi/extensions/session-review/` 扩展的同一会话中，依次执行以下原版内置命令：

| 编号 | 操作输入 | 预期结果 |
| --- | --- | --- |
| 3.1 | `/export ./tmp-review/baseline.html` | 正常生成以 `<!DOCTYPE html>` 开头的原版 HTML 文件 |
| 3.2 | `/export ./tmp-review/baseline.jsonl` | 正常生成逐行合法 JSONL 会话文件，可被 `/import` 或 `SessionManager.open()` 读取 |
| 3.3 | `/session` | 正常展示消息计数、Token 统计与费用，无格式异常 |
| 3.4 | `/tree`（查看后按 `Esc` 退出） | 正常展示分支树并可退出返回主输入栏，无按键或命令冲突 |
| 3.5 | `/reload` | 扩展正常热重载无报错，重载后再次运行 `/find slash-commands` 与 `/review-status` 仍正常响应 |

---

## 三、实践 08 复验记录填写模板

复验人完成上述检查后，可将下表贴入小组需求 Issue `#1` 评论区或实践 08 课程作业 Issue 中：

```markdown
### 实践 08 独立复验记录
- 复验人：@<GitHub账号>（非主要实现者）
- 课程版基线提交：`b13deeda133d97a8c5fd70b42e5c72960a1e174b`
- 小组交付提交：`<git rev-parse HEAD 输出>`
- 复验环境：<OS> / Node.js `<node -v>`
- 自动化测试结果：`node --test .pi/extensions/session-review/__tests__/*.test.ts` -> `<通过数/总数>`
- 用例 1（正常对照）：[通过 / 失败]（附原版 vs 改版截图与输出摘要）
- 用例 2（边界情况）：[通过 / 失败]（空会话、缺参、无匹配、脱敏均符合预期）
- 用例 3（原版回归）：[通过 / 失败]（`/export` HTML/JSONL、`/session`、`/tree`、`/reload` 正常）
- 结论：验收通过，建议关闭需求 Issue #1 并移至看板 Done。
```
