# Pi 项目级扩展：`session-review`

为课程版 Pi Agent（第 20 组，需求 Issue `#1`）提供纯本地、零 Token 消耗的会话复盘、凭据脱敏与关键词检索能力，不修改 `packages/coding-agent` 主干代码，也不影响原版 `/export`、`/session`、`/tree`、`/reload` 命令行为。

## 目录结构

```text
.pi/extensions/session-review/
├── index.ts                 # Pi 自动发现单入口，注册 /review-status、/export-md、/find
├── parser.ts                # 活动分支解析（提取 user / assistant / toolCall / toolResult）
├── redact.ts                # 常见凭据（sk-/ghp_/Bearer/API_KEY 等）正则脱敏引擎
├── find.ts                  # /find 参数解析、角色筛选、大小写不敏感检索与上下文摘要
├── export-md.ts             # /export-md Markdown 渲染与落盘
├── README.md                # 本使用说明
└── __tests__/
    ├── core.test.ts         # 解析、脱敏与入口骨架单元测试
    ├── export-md.test.ts    # /export-md 参数解析、渲染与落盘单元测试
    ├── find.test.ts         # /find 正常与边界场景单元测试
    └── integration.test.ts  # 基于课程版 Pi 构建产物的端到端与原版回归集成测试
```

## 已注册斜杠命令

### 1. `/find [--user|--assistant|--tool] <关键词>`

本地检索当前活动会话分支，不向远端模型发请求、零 Token 消耗。

- **角色筛选**（可选，默认检索全部角色）：
  - `--user`：仅检索用户消息
  - `--assistant`：仅检索助手文本回复（已自动跳过内部 `thinking` 块）
  - `--tool`：仅检索工具调用参数与工具执行结果（支持按工具名如 `read` 命中）
- **关键词匹配**：
  - 大小写不敏感子串匹配；
  - 含空格的关键词支持使用双引号或单引号包裹（如 `/find --assistant "export to html"`）；
  - 角色标志可写在关键词前或后；如需检索以 `--` 开头的内容，可使用 `--` 终止选项解析（如 `/find -- --tool`）。
- **输出格式**：展示命中总条数、总出现次数，每条标注 `[Turn N | role]`（工具条目附加工具名、`call/result` 与 `[error]`）及 `【关键词】` 前后上下文摘要；结果超过 10 条时自动截断并提示总数。

常用示例：

```text
/find slash-commands
/find --tool slash-commands.ts
/find --assistant "export to html"
/find --user API_KEY
```

### 2. `/review-status`

输出当前活动分支解析统计（轮次数、各角色条目数）及可脱敏凭据命中概览。

### 3. `/export-md [输出路径] [--no-tools] [--redact]`

将当前会话活动分支导出为标准 Markdown 文档（支持省略工具块与凭据脱敏）。

## 本地运行与测试

在仓库根目录执行：

```powershell
# 0. 全新检出需先安装依赖并构建 packages/*/dist（否则 tsc 与 integration.test.ts 会提示缺少构建产物）
npm install
npm run build

# 1. 运行全部单元测试与集成回归测试
node --test .pi/extensions/session-review/__tests__/*.test.ts

# 2. TypeScript 严格类型检查
npx tsc --ignoreConfig --noEmit --target ES2022 --module nodenext --moduleResolution nodenext --strict --skipLibCheck --allowImportingTsExtensions .pi/extensions/session-review/index.ts .pi/extensions/session-review/__tests__/core.test.ts .pi/extensions/session-review/__tests__/export-md.test.ts .pi/extensions/session-review/__tests__/find.test.ts .pi/extensions/session-review/__tests__/integration.test.ts

# 3. 启动课程版 Pi 并信任项目级扩展（--approve）
node .\packages\coding-agent\dist\cli.js --approve --model deepseek/deepseek-flash --tools read --no-skills --no-prompt-templates --no-mcp
```
