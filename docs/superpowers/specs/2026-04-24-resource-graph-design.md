# AgentDeck Resource Graph Design

## 一、概述

本文档定义 AgentDeck 下一阶段的 Resource Graph 设计。

AgentDeck 当前已经具备平台发现、Skill/MCP/插件展示、配置脱敏、明文 reveal、跨平台迁移和桌面打包能力。下一阶段如果继续在前端用零散规则判断“Skill 属于哪个 MCP/插件”“配置属于哪个资源”“迁移时要不要带子资源”，系统会越来越难维护，也容易出现用户已经指出过的归类不准、重复展示、配置收集不全等问题。

Resource Graph 的目标是把这些关系收敛为一张由后端统一产出的资源图谱：

- 平台安装实例
- 全局共享资源
- 插件资源
- MCP 服务
- Skill
- 配置项与敏感字段
- 资源之间的归属、依赖、引用和迁移关系

前端、迁移向导和配置 Doctor 后续都基于这张图工作，而不是各自重复猜测。

## 二、产品定位

下一阶段产品方向采用“中控台”路线：

- 不只做迁移工具
- 不只做诊断工具
- 而是统一做本机 AI 资源的查看、诊断、迁移、修复和安全管理

Resource Graph 是这条路线的底座。

## 三、设计目标

### 3.1 核心目标

1. 统一表示平台、插件、MCP、Skill、配置项之间的关系。
2. 将资源归属判断从前端迁移到 core/server 层。
3. 为迁移向导提供准确的“迁移闭包”：选中一个资源时自动知道要带哪些依赖和配置。
4. 为配置 Doctor 提供诊断依据：缺什么、从哪里读到、为什么未生效。
5. 让 UI 可以解释归类原因，而不是只给最终分组结果。

### 3.2 非目标

以下内容不进入 Resource Graph 第一阶段：

- 云端同步
- 团队权限模型
- 远端 marketplace 安装
- 自动修复所有配置问题
- 对所有未知 AI 平台做完整支持
- 复杂图数据库或外部存储

第一阶段只在内存中按请求生成图谱，并基于现有 adapter 扫描结果构建。

## 四、核心原则

### 4.1 后端产出关系，前端只展示

前端不再负责判断 Skill 属于 MCP、插件或全局共享资源。

前端可以做排序、折叠、筛选和视觉表达，但关系事实由后端提供。

### 4.2 图谱必须可解释

每条关系都要带上 `confidence` 和 `reason`。

例如：

- `exact_config_ref`：通过 `rawConfigRef` 精确匹配
- `path_containment`：通过文件路径位于插件目录下判断
- `skill_metadata`：通过 Skill 文档或 manifest 声明判断
- `name_heuristic`：通过名称规则推断

低置信度关系仍可展示，但 UI 需要标记为“推断”。

### 4.3 图谱不替代原始资源

现有 `ExtensionItem`、`ConfigEntry`、`Platform` 仍保留。

Resource Graph 是新的聚合视图，不要求第一阶段重写所有 adapter 返回结构。

### 4.4 迁移和 Doctor 复用同一张图

迁移、诊断、脱敏管理、资源详情页不应各自重新扫描和归类。

同一个平台详情请求内，图谱构建应只做一次，然后复用。

## 五、方案选择

### 5.1 方案 A：前端继续增强规则

做法：

- 保留当前前端分组逻辑
- 继续在 `app.tsx` 中增加各种路径和名称规则

优点：

- 改动最小
- UI 迭代最快

缺点：

- 归属规则会继续膨胀
- CLI、Tauri、迁移和 Doctor 无法复用
- 同一资源在不同页面可能被不同规则解释

结论：不推荐。

### 5.2 方案 B：每个 adapter 直接返回完整图谱

做法：

- 改造每个平台 adapter
- 让 adapter 自己输出该平台完整 Resource Graph

优点：

- 平台差异表达最准确
- 每个平台可以自由处理特殊目录和配置格式

缺点：

- adapter 协议变化大
- 多平台会重复实现相似图谱逻辑
- 第一阶段成本偏高

结论：适合作为长期演进目标，不适合作为第一步。

### 5.3 方案 C：core/server 层构建统一图谱

做法：

- adapter 继续返回现有资源列表和配置列表
- core/server 新增 graph builder
- graph builder 基于统一规则生成节点和边
- adapter 可逐步补充 metadata，提升图谱准确度

优点：

- 改动可控
- 能快速减少前端复杂度
- 迁移和 Doctor 可直接复用
- 允许后续平滑演进到 adapter 原生 graph metadata

缺点：

- 第一阶段仍有部分启发式规则
- 某些平台特例仍需要 adapter 提供额外 hints

结论：推荐采用。

## 六、数据模型

### 6.1 ResourceGraph

`ResourceGraph` 表示某个平台视角下的完整资源图谱。

建议字段：

- `platformId`
- `generatedAt`
- `nodes`
- `edges`
- `warnings`
- `stats`

### 6.2 ResourceNode

`ResourceNode` 表示图谱中的一个资源节点。

建议字段：

- `id`
- `kind`
- `name`
- `platformId`
- `source`
- `location`
- `enabled`
- `status`
- `rawRef`
- `description`
- `configRequirements`
- `metadata`

`kind` 建议支持：

- `platform`
- `global_scope`
- `plugin`
- `mcp`
- `skill`
- `config`
- `secret`

其中 `config` 和 `secret` 可以都来自 `ConfigEntry`，区别是 `isSecret`。

### 6.3 ResourceEdge

`ResourceEdge` 表示资源之间的关系。

建议字段：

- `id`
- `from`
- `to`
- `type`
- `confidence`
- `reason`
- `evidence`

`type` 建议支持：

- `contains`：平台包含资源、插件包含 Skill/MCP
- `owns`：MCP 拥有 Skill
- `requires_config`：Skill/MCP 需要配置项
- `uses_config`：资源当前已绑定配置项
- `declares`：Skill 文档声明某个配置需求
- `duplicates`：两个资源疑似重复
- `migrates_with`：迁移时应一起带上
- `conflicts_with`：目标平台已有冲突资源

### 6.4 GraphStats

`GraphStats` 用于 UI 快速展示。

建议字段：

- `platformCount`
- `pluginCount`
- `mcpCount`
- `skillCount`
- `configCount`
- `secretCount`
- `unresolvedSkillCount`
- `lowConfidenceEdgeCount`

## 七、图谱构建流程

第一阶段采用请求级构建，不引入持久化。

流程：

1. `PlatformManager` 获取平台信息。
2. 并发获取当前平台的 `skills`、`mcps`、`plugins`、`config`、`stats`。
3. `ResourceGraphBuilder` 将它们转换成节点。
4. 按规则生成关系边。
5. 计算 warning 和 stats。
6. API 返回图谱。

推荐接口：

```text
GET /platforms/:id/graph
```

Tauri 对应命令：

```text
get_resource_graph(platform)
```

CLI 对应命令：

```text
pnpm cli graph --platform cursor --json
```

## 八、关系推断规则

### 8.1 插件归属

优先级：

1. 资源路径位于明确插件目录下。
2. `rawConfigRef` 指向插件配置。
3. adapter 提供 `metadata.pluginKey`。
4. 名称或路径启发式推断。

输出：

- 插件 `contains` Skill/MCP
- 置信度根据来源分级

### 8.2 MCP 拥有 Skill

优先级：

1. Skill 显式声明 `ownerMcp`。
2. Skill 文档、路径或 package 归属能匹配 MCP 名称。
3. 配置需求或 raw ref 指向 MCP 配置。
4. 名称启发式推断。

输出：

- MCP `owns` Skill
- MCP 与 Skill 建立 `migrates_with`

### 8.3 配置归属

优先级：

1. `rawConfigRef` 精确匹配 ConfigEntry key。
2. Skill `configRequirements` 匹配 ConfigEntry key。
3. Skill `configHints` 匹配 ConfigEntry key 或环境变量名。
4. MCP 名称匹配配置路径。
5. 仅能归到平台级配置。

输出：

- 资源 `requires_config` ConfigEntry
- 已找到值时同时生成 `uses_config`

### 8.4 重复资源识别

重复判断不应只靠名称。

建议使用多字段组合：

- 规范化名称
- kind
- 文件路径
- source
- ownerMcp
- 插件归属
- description hash

输出：

- `duplicates` 边
- UI 展示为“疑似重复”，不自动合并

## 九、迁移向导复用图谱

迁移向导 v2 应基于图谱计算迁移闭包。

### 9.1 选择 MCP

自动带出：

- MCP 自身配置
- MCP 拥有的 Skill
- Skill 所需配置
- 插件内的相关子资源

### 9.2 选择 Skill

自动提示：

- 它是否属于某个 MCP
- 如果属于 MCP，单独迁移是否可能失效
- 需要哪些配置
- 目标平台是否已有同名或同 fingerprint 资源

### 9.3 选择插件

自动带出：

- 插件内 MCP
- 插件内 Skill
- 插件说明
- 目标平台是否支持插件级迁移
- 若不支持插件级迁移，则降级为迁移可移植子资源

## 十、配置 Doctor 复用图谱

配置 Doctor 使用图谱回答四类问题：

1. 这个资源需要哪些配置？
2. 当前哪些配置已经找到？
3. 找到的配置来自哪里？
4. 为什么仍然判定不可用？

第一阶段 Doctor 可以只输出诊断，不自动修复。

建议诊断状态：

- `healthy`
- `missing_required_config`
- `misplaced_config`
- `duplicate_config`
- `unresolved_owner`
- `low_confidence_mapping`
- `unsupported_target`

## 十一、UI 设计

### 11.1 新增“资源图谱”视图

当前横向导航建议演进为：

- 资源图谱
- 迁移接入
- 配置 Doctor
- 平台设置
- 脱敏管理

资源图谱页不需要第一阶段做复杂画布。优先用分组列表表达：

- 插件组
- MCP 组
- 独立 Skill
- 全局共享 Skill
- 未解析归属
- 平台配置

每组内展示：

- 资源名
- 来源
- 子资源数量
- 配置状态
- 置信度
- 归类原因

### 11.2 详情面板

选中任意节点后，右侧展示：

- 基础信息
- 关系解释
- 依赖配置
- 迁移影响
- Doctor 诊断摘要

### 11.3 低置信度提示

低置信度关系不要隐藏。

UI 应明确展示：

- “推断归属”
- “原因”
- “建议检查”

这样用户可以理解为什么系统这么归类，也能更快指出错误。

## 十二、API 与兼容策略

### 12.1 新增接口

新增：

```text
GET /platforms/:id/graph
```

返回 `ResourceGraph`。

### 12.2 现有接口保留

以下接口继续保留：

- `GET /platforms`
- `GET /platforms/:id/items`
- `GET /platforms/:id/config`
- `POST /platforms/:id/config/reveal`
- `POST /migrations/plan`
- `POST /migrations/apply`

第一阶段前端可以同时使用 graph 和旧接口，迁移完成后再逐步减少旧接口直接依赖。

### 12.3 安全约束

Graph 中不能包含 secret 明文。

配置节点只能包含：

- `valuePreview`
- `isSecret`
- `valueSource`
- `originFile`

明文仍只能通过已有 reveal 流程读取。

## 十三、测试策略

### 13.1 Core 单测

覆盖：

- 节点构建
- 插件归属
- MCP 拥有 Skill
- 配置需求匹配
- 重复资源识别
- 低置信度关系标记

### 13.2 Server 单测

覆盖：

- `GET /platforms/:id/graph`
- unknown platform 404
- graph 不返回 `valueRaw`
- stats 与节点数量一致

### 13.3 Web 类型与构建

覆盖：

- Resource Graph 类型消费
- 资源图谱页渲染
- 详情面板关系展示

### 13.4 回归验证

每次 graph builder 调整后，需要验证：

- Cursor skill/MCP 数量不回退
- Codex 插件 skill 归属不丢失
- WorkBuddy plugin skill 归属不丢失
- 全局共享 Skill 不混入平台本地资源
- 脱敏配置不泄露明文

## 十四、阶段拆分

### 阶段 1：Graph 类型与 API

目标：

- 定义 `ResourceGraph`、`ResourceNode`、`ResourceEdge`
- 实现 graph builder
- 新增 server/CLI/Tauri graph 接口
- 测试 graph 不泄露 secret 明文

完成后，UI 仍可保持旧展示。

### 阶段 2：前端切换到 Graph 数据源

目标：

- 将插件/MCP/Skill 分组从前端规则迁移到 graph
- 删除 `app.tsx` 中重复的归属推断逻辑
- 展示关系解释和置信度

完成后，当前归属混乱问题应明显减少。

### 阶段 3：迁移向导 v2

目标：

- 基于 graph 计算迁移闭包
- 展示自动带出的依赖资源
- 展示目标平台已有资源和冲突
- 迁移前提供风险摘要

### 阶段 4：配置 Doctor

目标：

- 基于 graph 输出资源配置健康状态
- 展示缺失、重复、错放和低置信度关系
- 第一阶段只给修复建议，不直接写入

## 十五、开放问题

当前设计已做出以下取舍：

- 第一阶段不引入持久化图数据库。
- 第一阶段不做复杂画布，只做可读的分组列表和详情解释。
- 第一阶段不自动修复 Doctor 发现的问题。
- 第一阶段不废弃旧接口，避免一次性重构过大。

后续实现前需要进一步确认：

1. Resource Graph 页面是否替代当前 Skill/MCP/插件三个页面，还是先并存。
2. 迁移向导 v2 是否需要先支持 Cursor -> Codex，再扩展到 WorkBuddy。
3. Doctor 是否需要在第一版提供“复制修复命令”。

## 十六、验收标准

第一阶段完成时，需要满足：

1. `GET /platforms/:id/graph` 可返回完整图谱。
2. 图谱不包含任何 `valueRaw`。
3. 每个 Skill、MCP、插件、配置项都有稳定 node id。
4. MCP 与 Skill 的关系由 graph 输出，而不是前端重新推断。
5. 每条非显式关系都有 `confidence` 和 `reason`。
6. CLI 可以输出 graph JSON。
7. Server 单测覆盖 graph 生成与 secret 安全。
8. README 或开发文档说明 graph 用途和接口。

