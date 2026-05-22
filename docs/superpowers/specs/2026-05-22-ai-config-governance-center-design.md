# AgentDeck AI 配置体检与治理中心设计

## 一、概述

本文档定义 AgentDeck 下一阶段的“AI 配置体检与治理中心”设计。

当前 AgentDeck 已经具备平台发现、Skill/MCP/插件扫描、配置脱敏、明文 reveal、跨平台迁移、Resource Graph、CLI/Web/Tauri/Electron 通路。继续直接增加页面会让功能分散：用户能看到资源，但不一定知道当前配置是否健康；能迁移资源，但迁移前后的依赖闭包、目标冲突和回滚安全性还不够明确；能看到配置，但缺少“怎么修”的操作路径。

下一阶段采用“体检报告作为入口”的产品结构：

- 资源体检中心：统一回答当前平台有哪些阻塞、风险、优化项和健康项。
- 配置修复建议：从诊断项直接给出缺什么、从哪里配置、如何验证是否生效。
- 迁移增强：迁移前展示依赖闭包、目标已有资源、备份和回滚边界。
- Resource Graph 可视化：解释资源归属、配置依赖、迁移关系和低置信度判断。

这四块不作为孤立页面实现，而是围绕同一份诊断模型和资源图谱协作。

## 二、产品目标

### 2.1 核心目标

1. 让用户打开平台后优先看到“当前配置是否可用”，而不是只看到资源列表。
2. 将缺配置、重复资源、归属不确定、迁移风险等问题统一为可解释诊断项。
3. 对每个问题提供下一步动作：查看资源、查看关联配置、复制修复片段、进入迁移预览、查看图谱解释。
4. 将迁移从“复制资源”升级为“带依赖闭包、目标冲突、备份回滚提示的安全操作”。
5. 将 Resource Graph 从底层 API 能力升级为 UI 可读的解释层。

### 2.2 非目标

第一阶段不做以下内容：

- 云端同步、账号体系、团队权限。
- 远端插件市场安装。
- 自动修复所有环境变量和第三方 token。
- 图数据库或持久化图谱存储。
- 对每个未知平台做完整自动写入。
- 在未预览和未确认的情况下自动修改用户配置。

第一阶段允许提供“复制配置片段”和“打开/跳转到相关资源”的辅助动作；真实写入仍走现有迁移或 apply 预览流程。

## 三、推荐方案

采用方案 A：以“体检报告”为主入口，串联诊断、修复、迁移和图谱。

不采用四个独立页面并行的原因：

- 问题项、配置项、资源归属和迁移闭包本质上来自同一批数据。
- 如果前端分别实现四套判断逻辑，后续会再次出现归类不一致和重复扫描。
- 用户更需要先知道“哪里坏了、怎么修”，而不是先学习四个功能入口。

第一阶段入口结构：

```text
平台选择
  └─ 体检中心
      ├─ 阻塞问题
      ├─ 风险问题
      ├─ 优化建议
      └─ 健康项

诊断项详情
  ├─ 问题解释
  ├─ 影响资源
  ├─ 关联配置
  ├─ 建议动作
  └─ 图谱解释
```

## 四、核心模型

### 4.1 `HealthReport`

`HealthReport` 是体检中心的核心输出，由 core/server 层基于 `PlatformDetailSnapshot` 和 `ResourceGraph` 生成。

建议结构：

```ts
interface HealthReport {
  platformId: string;
  generatedAt: string;
  summary: {
    score: number;
    blockerCount: number;
    warningCount: number;
    suggestionCount: number;
    healthyCount: number;
  };
  issues: DiagnosticIssue[];
}
```

`score` 只作为排序和概览使用，不作为绝对质量评价。第一阶段可采用简单规则：

- 初始 100 分。
- 每个 blocker 扣 20 分。
- 每个 warning 扣 8 分。
- 每个 suggestion 扣 2 分。
- 最低为 0。

### 4.2 `DiagnosticIssue`

诊断项需要可解释、可跳转、可操作。

```ts
interface DiagnosticIssue {
  id: string;
  severity: "blocker" | "warning" | "suggestion" | "healthy";
  category:
    | "missing_required_config"
    | "unresolved_owner"
    | "duplicate_resource"
    | "secret_exposure"
    | "migration_conflict"
    | "inactive_resource"
    | "healthy_dependency";
  title: string;
  description: string;
  resourceRefs: ResourceRef[];
  configRefs: ConfigRef[];
  evidence: string[];
  actions: RemediationAction[];
}
```

### 4.3 `RemediationAction`

第一阶段支持以下动作类型：

- `view_resource`：跳转到资源详情。
- `view_config`：跳转到平台设置或脱敏管理。
- `copy_env_snippet`：复制 `KEY=value` 或 `export KEY=...` 占位片段。
- `open_migration_preview`：进入迁移预览，并预选相关资源。
- `open_graph_focus`：打开 Resource Graph，并聚焦相关节点。
- `reveal_secret`：触发现有 reveal 流程，只在用户主动点击时读取明文。

不在第一阶段支持自动写入任意 shell profile，因为不同 shell、平台和安全边界差异较大。

## 五、诊断规则

### 5.1 阻塞问题

阻塞问题表示资源很可能无法正常运行。

首批规则：

1. Skill 声明 `manual_required` 配置，但当前 snapshot/config/environment 未识别到对应 key。
2. MCP 已启用，但缺少关键 URL、command、args 或 env 引用。
3. Skill 标注 ownerMcp，但 Resource Graph 中没有对应 MCP 节点。
4. 插件或 MCP 关联的 Skill 存在，但目标平台不支持其运行所需配置。

### 5.2 风险问题

风险问题表示当前能运行，但后续容易误判或迁移失败。

首批规则：

1. 同名或同签名 Skill 同时存在于平台本地和全局共享目录。
2. 同名 MCP 同时出现在多个配置源。
3. Resource Graph 中存在低置信度归属关系。
4. 敏感字段以明文 URL query 或普通配置值出现。
5. 已安装平台的 discoverable 数量明显大于 enabled 数量，但 UI 中没有解释原因。

### 5.3 优化建议

优化建议不代表错误，只提示可以整理。

首批规则：

1. 某 MCP 迁移时可以附带多个关联 Skill。
2. 某插件可迁移子资源与插件本体需要分开处理。
3. 某资源可从平台本地上升为全局共享。
4. 某配置项可被多个 Skill 复用，应统一到环境变量或平台配置。

### 5.4 健康项

健康项用于证明系统不是只报错。

首批规则：

1. Skill 的必配项全部已识别。
2. MCP 已启用且存在关联配置。
3. 插件下的 Skill/MCP 能正确归属。
4. 迁移目标没有同名冲突。

## 六、迁移增强设计

迁移入口仍保留现有“迁移接入”，但迁移预览需要增强为四段：

1. 源资源：用户选择的 Skill/MCP/插件子资源。
2. 依赖闭包：由 Resource Graph 推导需要一起考虑的 Skill、MCP、配置项。
3. 目标状态：目标平台已有、缺失、冲突、不可迁移。
4. 安全操作：将要创建/修改的文件、备份路径、可回滚说明。

第一阶段回滚策略：

- 迁移执行前为将要修改的配置文件创建 timestamp backup。
- 迁移结果记录 `changedFiles` 和 `backupFiles`。
- UI 显示“可手动回滚路径”，但不实现一键回滚。

不实现一键回滚的原因是不同平台配置文件可能在迁移后被用户或平台立即改写；盲目覆盖风险较高。第一阶段先保证备份存在和路径明确。

## 七、配置修复建议设计

配置修复建议依赖 Skill 的 `configRequirements`、`configHints`、当前 `ConfigEntry` 和环境变量扫描结果。

每个缺失配置项展示：

- 配置 key。
- 来源：Skill 文档、MCP 配置、插件 manifest 或启发式识别。
- 当前状态：未识别、已在环境变量中识别、已在平台配置中识别、存在但疑似未被当前平台读取。
- 推荐位置：环境变量、平台配置文件、MCP env 字段。
- 复制片段：例如 `export SEATALK_APP_ID="..."` 或 JSON/TOML 占位片段。

第一阶段不要求用户在 UI 中输入真实 secret；避免把敏感值引入 Web 状态。明文查看继续走现有 reveal/copy 机制。

## 八、Resource Graph 可视化设计

Resource Graph 第一阶段不做复杂自由拖拽图，而做“可解释的邻接视图”：

- 左侧：节点列表，按平台、插件、MCP、Skill、配置分组。
- 中间：选中节点的一阶关系。
- 右侧：关系解释，包括 reason、confidence、evidence。

支持的聚焦入口：

- 从诊断项打开，聚焦问题资源。
- 从 MCP 打开，展示 MCP -> Skill -> Config。
- 从 Skill 打开，展示 Skill -> Required Config、Skill -> Owner MCP/Plugin。
- 从迁移预览打开，展示源资源和依赖闭包。

第一阶段不做全量大图画布。原因是本机资源数量可能较多，自由图在信息密度和性能上都不如聚焦视图。

## 九、前端信息架构

新增顶层横向导航项：

- `体检中心`
- `插件`
- `MCP 服务器`
- `技能`
- `平台设置`
- `脱敏管理`
- `迁移接入`
- `资源图谱`

默认进入平台后打开 `体检中心`。

体检中心布局：

- 顶部：健康分、阻塞/风险/建议/健康数量。
- 中部：按 severity 分组的诊断列表。
- 右侧或下方：选中诊断项详情。
- 操作区：跳转、复制片段、打开迁移预览、查看图谱。

UI 原则：

- 不用大面积复杂图表作为主视图。
- 诊断项必须能解释“为什么”。
- 所有写入动作必须经过预览。
- 敏感值默认不展示明文。

## 十、后端与数据流

### 10.1 新增 core 能力

新增纯函数：

```ts
buildHealthReport(input: {
  snapshot: PlatformDetailSnapshot;
  graph: ResourceGraph;
}): HealthReport
```

该函数不读文件、不访问网络，只消费已有扫描结果，便于测试。

### 10.2 新增 API/CLI/Tauri 通路

建议新增：

- HTTP：`GET /platforms/:id/health`
- CLI：`pnpm cli health --platform cursor --json`
- Tauri：`get_platform_health(platform)`
- Web API：`getPlatformHealth(id)`

第一阶段可以在 server/CLI/Tauri 中通过 `getPlatformSnapshot` + `getResourceGraph` 构建 health report。后续如性能不足，再把 snapshot 与 graph 构建合并为单次内部扫描。

### 10.3 缓存策略

Web 侧沿用当前短时 snapshot 缓存；health report 使用同样 TTL。

在一次平台切换中，应避免以下重复扫描：

- snapshot 一次。
- graph 一次。
- health 基于 snapshot/graph 派生，不单独重新读取 adapters。

## 十一、错误处理与安全

### 11.1 错误处理

- 单条诊断规则失败不应导致整个 HealthReport 失败。
- 规则失败时生成 warning issue，标记为 `diagnostic_rule_failed`。
- 平台扫描失败时显示平台级错误，不渲染误导性健康分。
- 迁移预览失败不影响体检报告本身。

### 11.2 安全边界

- HealthReport 不包含 `valueRaw`。
- 配置修复片段只提供占位值，不生成真实 secret。
- reveal/copy 明文继续走受保护接口。
- 自动写入动作必须经过现有 session token 和预览流程。
- 备份文件路径必须展示给用户，但不在报告中包含明文敏感值。

## 十二、测试计划

### 12.1 Core 单测

覆盖：

- 缺必配配置生成 blocker。
- 重复资源生成 warning。
- 低置信度 graph edge 生成 warning。
- 已配置 Skill 生成 healthy。
- HealthReport JSON 不包含 `valueRaw`。

### 12.2 Server/CLI 测试

覆盖：

- `GET /platforms/:id/health` 返回 200。
- unknown platform 返回 404。
- CLI `health --json` 输出可解析 JSON。
- 输出不包含 `valueRaw`。

### 12.3 Web 测试

覆盖：

- 平台默认进入体检中心。
- blocker/warning/suggestion/healthy 分组可渲染。
- 点击诊断项能显示详情和 actions。
- `open_graph_focus` 能切换到资源图谱视图并聚焦节点。
- `copy_env_snippet` 不复制真实明文。

### 12.4 手动验收

使用本机 Cursor/Codex/WorkBuddy 验收：

- 缺配置 Skill 能被识别并展示修复建议。
- 已配置 Skill 能显示为健康项。
- MCP 下关联 Skill 能在体检和图谱中解释。
- 迁移预览显示目标已有/缺失状态。

## 十三、实施顺序

1. 定义 `HealthReport`、`DiagnosticIssue`、`RemediationAction` 类型。
2. 实现 `buildHealthReport` 纯函数和核心单测。
3. 增加 server/CLI/Tauri/Web API 通路。
4. 前端新增 `体检中心` 页面，默认入口切到体检中心。
5. 前端新增诊断项详情和 action handlers。
6. 增强迁移预览展示依赖闭包、目标状态和备份提示。
7. 新增 Resource Graph 聚焦视图。
8. 跑完整 typecheck/test/build，并用真实平台做手动验收。

## 十四、范围控制

第一阶段完成后，用户应该能做到：

- 快速判断某个平台的 AI 配置是否健康。
- 明确看到哪些 Skill/MCP/插件缺配置或归属不确定。
- 对缺失配置获得可执行的修复建议。
- 在迁移前理解会带走哪些依赖和目标平台是否已有。
- 通过图谱视图解释资源关系，而不是依赖猜测。

第一阶段不承诺：

- 一键自动修复所有配置。
- 一键回滚所有迁移。
- 全量自由拖拽图谱画布。
- 云端模板市场。

这些内容保留到后续阶段。
