# AgentDeck（AI Platform Manager）

AgentDeck 是一个本机 AI 平台配置管理器，目标是统一查看和管理多平台的：

- 平台安装状态
- MCP 服务与技能（Skills）
- 配置项与敏感字段（脱敏展示 + 明文查看/复制）
- 配置要求（手工必配/自动处理/可选配置）

目前主要覆盖平台：`Cursor`、`Codex`、`Claude Code`、`WorkBuddy`、`Global Skills`。

## 1. 仓库结构

- `packages/core`：核心类型、平台契约、编排和脱敏逻辑
- `packages/adapters`：平台适配器与本地配置扫描
- `packages/server`：Fastify API（本地服务）
- `packages/web`：React + Vite 管理台
- `packages/cli`：命令行入口（可直接读取平台数据）
- `packages/desktop`：Electron 桌面端
- `packages/desktop-tauri`：Tauri 桌面端（更小体积）

## 2. 环境要求

- Node.js 18+
- pnpm 10+
- macOS 打包附加要求：
- Electron 打包：无额外要求（默认不签名）
- Tauri 打包：需要 Rust toolchain（`cargo`、`rustc`），并可执行 `node`

安装依赖：

```bash
pnpm install
```

## 3. 常用命令速览

### 3.1 开发命令

```bash
# Web 开发（自动探测/拉起后端）
pnpm dev

# Server + Web 并行开发
pnpm dev:both

# CLI
pnpm cli platforms
```

### 3.2 构建命令

```bash
# 核心构建链（core + adapters）
pnpm build:core-stack

# 服务构建链（core + adapters + server + web）
pnpm build:service-stack

# CLI 构建链（core + adapters + cli）
pnpm build:cli-stack

# 全量工作区构建
pnpm build
```

### 3.3 桌面应用命令

```bash
# Electron：构建并启动
pnpm app:start

# Electron：仅构建桌面运行产物
pnpm app:build

# Tauri：本地开发
pnpm tauri:dev
```

### 3.4 打包命令（macOS）

```bash
# Electron 打包（dmg + zip）
pnpm app:package:mac

# Electron 打包（app dir）
pnpm app:package:mac:dir

# Tauri 打包（app + dmg）
pnpm app:package:tauri:mac

# Electron 指定架构打包
pnpm app:package:mac:arm64
pnpm app:package:mac:x64
pnpm app:package:mac:universal

# Tauri 指定架构打包
pnpm app:package:tauri:mac:arm64
pnpm app:package:tauri:mac:x64
```

在 Apple Silicon 机器上直接执行默认 macOS 打包命令时，产物通常是当前机器架构（`arm64`）。
如果要给 Intel Mac 分发，请使用 `x64` 脚本；如果希望 Electron 一个包同时覆盖 Intel + Apple Silicon，可以使用 `app:package:mac:universal`。
Tauri 的 `x64` 构建需要本机 Rust 安装 `x86_64-apple-darwin` target（可用 `rustup target add x86_64-apple-darwin`）。

### 3.5 Resource Graph

Resource Graph 会把一个平台视角下的 `platform`、`plugin`、`mcp`、`skill`、`config`、`secret` 节点和它们之间的归属、依赖、引用、重复、迁移关系统一起来，用来支持：

- 迁移闭包：选中一个资源后，能看清楚要一起带走哪些依赖和配置
- 归属解释：说明某个 Skill / MCP / 插件为什么被分到当前位置
- 配置要求：提示某个资源还缺哪些配置，或者配置从哪里来
- 重复识别：帮助发现看起来像重复的资源

使用方式：

```bash
# 摘要
pnpm cli graph cursor

# JSON
pnpm cli graph cursor --json

# JSON（脚本/管道场景，避免 pnpm lifecycle header）
pnpm --silent cli graph cursor --json

# 过滤摘要
pnpm cli graph cursor --kind skill
```

- HTTP：`GET /platforms/:id/graph`
- Web：`getResourceGraph(id)`
- Tauri：`get_resource_graph(platform_id)`

安全边界：

- graph 本身不输出 `valueRaw`
- CLI 在输出前会再剥离一层 `valueRaw`
- 明文仍然只走 config reveal：`POST /platforms/:id/config/reveal`、`reveal_config`、`config-reveal`

### 3.6 Migration Acceptance Center

受治理的迁移会创建本机 ChangeRecord，并在迁移后运行本地 acceptance 检查；acceptance report 会回写并保存在该变更记录上，方便在变更中心查看迁移是否满足基础验收条件。

验收检查覆盖目标资源检测、配置项检查、MCP 配置解析，以及 URL-command 校验。该流程只读取本机配置和变更记录，不会调用远端 MCP endpoint，也不会返回未脱敏的原始 secrets。

- `GET /api/changes/:id/acceptance`：读取指定变更记录上的 acceptance report
- `POST /api/changes/:id/acceptance/run`：重新运行本地 acceptance 并把报告保存回变更记录

写入和 rerun 类路由需要前端先通过 `/api/session` 获取本机会话 Token，并在请求里带上 `x-agentdeck-session`。

### 3.7 Distribution Baseline

发布前可以运行轻量级分发基线检查，确认 Electron 和 Tauri 的预期产物路径是否存在：

```bash
pnpm check:distribution
```

默认模式会输出 JSON 报告并保持非阻断，即使有缺失产物也会退出 0，适合本地巡检或记录当前分发状态。

当前检查项会按根 `package.json` 的版本号生成真实产物路径，包括 Electron 的 `AgentDeck-${version}-arm64.dmg`、`AgentDeck-${version}-x64.dmg`、对应 ZIP、`release/mac/AgentDeck.app`，以及 Tauri 的 `AgentDeck_${version}_aarch64.dmg`。

```bash
pnpm check:distribution -- --strict
```

strict 模式同样输出 JSON 报告，但只要预期产物缺失就会以非 0 状态退出，适合发布门禁或手工验收前确认产物已经齐备。

## 4. 运行方式（完整）

### 方式 A：Web（推荐开发）

```bash
pnpm dev
```

- 默认地址：`http://localhost:5173/`
- `web` dev server 会检查 `http://127.0.0.1:3000/health`
- 若后端未启动，会自动拉起 `@ai-platform-manager/server`
- 可通过 `VITE_API_BASE` 切换到外部后端
- 写入和明文 reveal 接口需要前端先从 `/api/session` 获取本地会话 Token；若前端不在默认 `5173` 端口，可用 `AGENTDECK_ALLOWED_ORIGINS=http://localhost:xxxx` 追加允许的 UI Origin

### 方式 B：独立后端 + 前端

```bash
pnpm --filter @ai-platform-manager/server dev
pnpm --filter @ai-platform-manager/web dev
```

适合你单独调试 server 或代理行为。

### 方式 C：CLI 直驱

```bash
pnpm cli platforms
pnpm cli items --platform cursor --kind skill
pnpm cli items --platform codex --kind mcp
pnpm cli config --platform workbuddy --json
pnpm cli stats --platform cursor
pnpm cli snapshot --platform cursor --json
pnpm cli health --platform cursor --json
```

适合自动化脚本、终端巡检和快速核对数据。
`snapshot` 会一次性返回平台详情、Skill、MCP、插件、脱敏配置和统计信息，桌面端切换平台也优先使用该快照以减少重复扫描。
`health` 会基于平台 snapshot 和 Resource Graph 生成体检报告，输出阻塞问题、风险问题、优化建议和健康项。该命令不输出 `valueRaw`，只提供脱敏配置预览和安全操作建议。

### 方式 D：Electron 桌面端

```bash
pnpm app:start
```

- 会先执行桌面所需构建，再启动 Electron 应用
- 应用内部托管 web 资源并启动本地服务

### 方式 E：Tauri 桌面端

```bash
pnpm tauri:dev
```

- 前端通过 Tauri `invoke` 调用 Rust 命令
- Rust 再调用本地 CLI 读取平台数据
- 构建阶段会自动准备 Tauri runtime 资源（内置 CLI 运行目录）
- 运行阶段需要可执行 `node`（已内置多路径探测：PATH/Homebrew/NVM/Volta）

## 5. 打包产物路径

### Electron

- `packages/desktop/release/*.dmg`
- `packages/desktop/release/*.zip`
- `packages/desktop/release/mac-arm64/*.app`

### Tauri

- `packages/desktop-tauri/src-tauri/target/release/bundle/macos/*.app`
- `packages/desktop-tauri/src-tauri/target/release/bundle/dmg/*.dmg`

## 6. 使用说明（功能层）

1. 左侧选择平台（Cursor/Codex/Claude Code/WorkBuddy/Global Skills）
2. 菜单切换查看：
- `体检中心`：默认入口，展示健康分、阻塞问题、风险问题、优化建议和健康项，并提供跳转资源、复制配置片段、打开迁移预览等安全动作
- `资源图谱`：聚焦展示平台、插件、MCP、Skill 和配置之间的关系，解释归属 reason 和 confidence
- `技能`：按 MCP 分组展示技能、来源、功能简介、手工必配状态
- `MCP 服务器`：查看已启用 MCP 及配置引用
- `平台设置`：查看平台级配置与配置路径
- `脱敏管理`：统一管理敏感字段，支持查看明文与复制明文
- `迁移接入`：支持多选 Skill/MCP/插件子资源迁移，展示目标已有状态、依赖闭包和相关健康诊断
- `变更中心`：迁移执行会生成本机 ChangeRecord，写入前备份到 `~/.agentdeck/backups/<changeId>/`，记录保存到 `~/.agentdeck/changes/<changeId>.json`。迁移页会展示最近变更和 completed 变更的回滚入口
3. 右侧检查器可查看当前资源详情与关联配置

Resource Graph 同时作为 CLI/API/Tauri/Web 能力提供，UI 中的 `资源图谱` 和迁移闭包提示都基于这套关系数据。

## 7. 验证命令

```bash
pnpm --filter @ai-platform-manager/core typecheck
pnpm --filter @ai-platform-manager/server test
pnpm --filter @ai-platform-manager/cli test
pnpm --filter @ai-platform-manager/web test
pnpm --filter @ai-platform-manager/desktop-tauri test
pnpm --silent cli health --platform cursor --json
cargo fmt --check --manifest-path packages/desktop-tauri/src-tauri/Cargo.toml
cargo check --manifest-path packages/desktop-tauri/src-tauri/Cargo.toml
```

如果要看更大的集成面，再补跑：

```bash
pnpm typecheck
pnpm test
pnpm build
```

## 8. 已知实现说明

- `Cursor` apply 目前为受控预览写入，不直接改生产配置：
- 预览文件：`~/.cursor-manager-preview.json`
- `Claude Code` 安装判定基于 `claude` 可执行命令，避免仅目录存在的误判
- 环境变量收集支持多来源（shell 配置、`.env`、部分 key-store/json 文件）
- 本地 HTTP 服务只默认允许 `localhost/127.0.0.1:5173` 作为浏览器 Origin；所有 POST 写入和敏感配置 reveal 还需要 `x-agentdeck-session` 会话头，降低恶意本地网页跨端口触发写入或读取明文的风险
- 配置列表接口只返回脱敏值；明文仅在用户点击查看或复制时通过受保护的 reveal 接口临时读取
- 配置变更中心 V1 只接管迁移写入；备份永久保存在本机 `~/.agentdeck/backups`，不会上传或通过 API 返回备份内容
- Tauri 直连模式暂不支持配置变更中心 V1；当前 V1 覆盖 Web/Electron 的 HTTP 本地服务路径，Tauri 后续需要补 CLI/Rust command parity
