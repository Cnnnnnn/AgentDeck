# AgentDeck 迁移验收中心 V1 设计

## 一、背景

AgentDeck 已经具备跨平台迁移预览、受治理迁移执行、ChangeRecord、执行前备份和回滚入口。当前迁移链路能回答“写入了什么、能不能回滚”，但还不能稳定回答“迁移后目标平台是否真的识别并可用”。

这会影响用户信任：迁移接口返回成功，不代表目标平台已经重新扫描到资源、必配配置完整、MCP 配置可解析，或者轻量启动检查通过。

迁移验收中心 V1 的目标是把迁移闭环从“写入完成”推进到“写入后有证据”。V1 采用“静态验收 + 轻量运行验收”，并把验收结果挂到 ChangeRecord 上。分发方向本阶段只做基础校验，确保可分发包有明确版本、架构、构建产物和安装后启动检查，不做完整自动更新系统。

## 二、目标

### 2.1 产品目标

- 迁移后自动生成验收结果，告诉用户资源是否被目标平台识别。
- 当验收失败或有风险时，能看到原因、证据、建议动作和回滚入口。
- 验收过程不执行真实业务操作，不调用用户外部 API。
- 分发基础校验能让用户确认当前安装包版本、架构和启动健康状态。

### 2.2 工程目标

- 复用已有 ChangeRecord、ChangeStore、Resource Graph、HealthReport 和 PlatformManager。
- 验收逻辑放在 server/core 层，Web 只展示结果，不复制判断规则。
- Tauri 直连模式维持现状，不接入变更中心和迁移验收中心 V1。
- 分发基础校验优先沉淀为可测试脚本和文档，不引入云端发布服务。

## 三、范围

### 3.1 V1 覆盖

- Skill 迁移后的目标平台识别验收。
- MCP 迁移后的目标平台识别验收。
- MCP 配置结构轻量验收。
- Skill/MCP 配置要求满足度验收。
- ChangeRecord 中记录验收报告。
- UI 在迁移页/变更中心区域展示验收状态、证据和回滚动作。
- 分发基础校验：版本信息、macOS 架构标识、构建产物路径、安装后启动检查。

### 3.2 V1 不覆盖

- 不真实调用 MCP 对应的外部业务 API。
- 不自动补全缺失配置。
- 不对用户密钥做有效性探测。
- 不实现完整自动更新、签名、公证、增量更新或发布后台。
- 不接入 Tauri 直连模式的变更中心命令。
- 不为每个 MCP 定制业务级 smoke test。

## 四、核心概念

### 4.1 AcceptanceReport

每次 governed migration 完成后生成一份验收报告，并写回同一个 ChangeRecord。

```ts
type AcceptanceStatus = "passed" | "warning" | "failed" | "skipped";

type AcceptanceCheckKind =
  | "target_resource_detected"
  | "required_config_satisfied"
  | "mcp_config_parseable"
  | "mcp_lightweight_startable"
  | "distribution_smoke_ready";

interface AcceptanceReport {
  status: AcceptanceStatus;
  generatedAt: string;
  checks: AcceptanceCheck[];
  summary: {
    passed: number;
    warning: number;
    failed: number;
    skipped: number;
  };
}

interface AcceptanceCheck {
  id: string;
  kind: AcceptanceCheckKind;
  status: AcceptanceStatus;
  resource?: ChangeResource;
  title: string;
  description: string;
  evidence: string[];
  remediationActions: AcceptanceRemediationAction[];
}

interface AcceptanceRemediationAction {
  type: "view_resource" | "view_config" | "open_change" | "rollback_change" | "open_distribution_doc";
  label: string;
  resourceId?: string;
  configKey?: string;
  changeId?: string;
}
```

### 4.2 ChangeRecord 扩展

V1 在现有 ChangeRecord 上增加可选字段：

```ts
interface ChangeRecord {
  acceptance?: AcceptanceReport;
}
```

迁移写入失败时不运行验收。迁移写入成功但验收失败时，ChangeRecord 仍保持 `completed`，验收状态由 `acceptance.status` 表达。原因是“写入成功”和“迁移可用”是两个不同事实，不能混成一个状态。

## 五、验收流程

### 5.1 触发时机

验收在 governed migration 完成后同步触发：

1. `GovernedMigrationService` 完成写入并得到 completed ChangeRecord。
2. `MigrationAcceptanceService` 读取 completed ChangeRecord。
3. 重新扫描目标平台 snapshot。
4. 对 ChangeRecord.resources 逐个生成验收 checks。
5. 将 AcceptanceReport 写回 ChangeRecord。
6. API 返回带 acceptance 的 ChangeRecord。

如果验收过程出现内部异常，不能让迁移执行接口整体失败。此时生成 `warning` 报告，说明“迁移写入成功，但验收过程失败”，并保留错误证据。

### 5.2 静态验收

静态验收主要回答目标平台是否识别到资源。

Skill 验收：

- 在目标平台 `listItems("skill")` 或 snapshot.skills 中匹配资源。
- 匹配规则按优先级：
  - `id` 精确匹配。
  - `name` 精确匹配。
  - Resource Graph duplicate signature 命中。
- 未命中则 `failed`。

MCP 验收：

- 在目标平台 `listItems("mcp")` 或 snapshot.mcps 中匹配资源。
- 如果 MCP 有 rawConfigRef，证据里记录配置引用路径。
- 未命中则 `failed`。

### 5.3 配置验收

配置验收主要回答必配项是否满足。

来源：

- 目标平台 snapshot.config。
- 目标资源 `configRequirements`。
- 现有 HealthReport 中的 `missing_required_config` 诊断。

规则：

- 没有手工必配项：`passed`。
- 所有手工必配项在 config 或环境变量来源中有匹配：`passed`。
- 部分缺失：`warning`。
- 目标资源无法识别且无法判断配置：`skipped`，由资源识别 check 负责失败。

验收报告不能包含 `valueRaw`。证据只允许使用 config key、originFile、valuePreview、valueSource、isSecret。

### 5.4 MCP 轻量运行验收

MCP 轻量验收不做真实业务调用，只做本地可解释检查。

V1 检查项：

- MCP 配置 JSON 可解析。
- command/url/transport 等关键字段存在。
- 对本地 command 型 MCP：检查 command 是否可解析为可执行文件或可通过 shell PATH 找到。
- 对 remote/http 型 MCP：只校验 URL 格式和必需 query/env 配置存在，不发起外部请求。
- 对无法识别 transport 的 MCP：返回 `warning`，说明暂不能轻量确认。

V1 不启动长期 MCP 进程。对于可执行文件检查，只允许短时 `which`/路径存在检查，不运行目标命令。

## 六、API 设计

### 6.1 查询验收报告

```http
GET /changes/:id/acceptance
```

返回 ChangeRecord 上的 `acceptance`。如果 ChangeRecord 存在但尚未验收，返回 404，响应信息为 `Acceptance report is not available for change: <id>`。如果 ChangeRecord 不存在，返回现有 change detail 风格的 404。

### 6.2 重新运行验收

```http
POST /changes/:id/acceptance/run
```

V1 只允许对 `completed` 变更运行。`pending`、`failed`、`rolled_back` 都返回 409，避免对未完成、失败或已恢复状态产生误导。

返回更新后的 ChangeRecord。

### 6.3 迁移执行返回

现有：

```http
POST /changes/migrations/apply
```

返回值继续是 `GovernedMigrationApplyResult`，其中 `change` 包含 `acceptance`。

## 七、UI 设计

### 7.1 迁移页结果区

执行迁移后在“最近执行结果”中增加：

- 验收总状态：通过 / 有风险 / 失败 / 跳过。
- checks 数量：passed、warning、failed、skipped。
- 主要失败原因的前 3 条。
- “查看详情”和“回滚”动作。

### 7.2 最近变更区

每条 ChangeRecord 增加验收 pill：

- `passed`：绿色，文案“验收通过”。
- `warning`：黄色，文案“验收有风险”。
- `failed`：红色，文案“验收失败”。
- `skipped`：灰色，文案“未验收”。

点击变更项展开验收详情，显示 check 列表、证据和建议动作。

### 7.3 分发基础校验展示

V1 不新增复杂发布后台。UI 可以在“平台设置”或“关于 AgentDeck”区域展示：

- 当前 app version。
- 当前运行形态：Web / Electron / Tauri。
- macOS 架构：arm64 / x64 / universal / unknown。
- 后端健康：本地 HTTP 服务或 Tauri invoke 可用性。
- 构建信息来源：package.json 或桌面 app metadata。

该展示不阻塞迁移验收中心实现，可以作为后续小任务接入。

## 八、分发基础校验

### 8.1 版本信息

统一读取根 `package.json` version，并在 Electron/Tauri 构建中保持一致。V1 不引入独立 release manifest。

### 8.2 构建产物校验

README 和脚本需要清楚区分：

- Electron arm64。
- Electron x64。
- Electron universal。
- Tauri arm64。
- Tauri x64。

每类产物至少提供：

- 产物路径。
- 架构检查命令。
- 启动 smoke 命令或手动检查步骤。

### 8.3 安装后启动检查

V1 的安装后检查只覆盖：

- app 能启动。
- 本地后端或 Tauri invoke 能返回平台列表。
- `GET /health` 或等价命令可用。
- `/changes` 能返回数组。

不检查自动更新，也不检查系统级签名/公证。

## 九、错误处理与安全边界

- 验收失败不能自动回滚，只提供显式回滚入口。
- 验收报告不能包含 `valueRaw`。
- 重新运行验收属于写操作，因为它会更新 ChangeRecord，必须继续使用 session token。
- MCP 轻量验收不能调用外部业务 API。
- remote/http MCP 不主动联网，避免泄露 token 或触发第三方侧效果。
- command 型 MCP 不运行目标命令，只做可解析检查。
- 验收失败和迁移失败分开表达，避免把“写入成功但不可用”误判为写入失败。

## 十、测试策略

### 10.1 Core

- AcceptanceReport 聚合状态计算。
- check status 到 report status 的归约规则。
- secret-safe 断言，确保报告序列化后不出现 `valueRaw`。

### 10.2 Server

- completed migration 自动生成 acceptance。
- 目标平台未识别资源时生成 failed check。
- 缺失必配配置时生成 warning check。
- MCP command 不存在时生成 warning 或 failed，具体由 check 类型区分。
- remote/http MCP 不发外部请求。
- `POST /changes/:id/acceptance/run` 受 session token 保护。

### 10.3 Web

- 最近执行结果展示 acceptance pill。
- 最近变更列表展示 acceptance 状态。
- failed/warning checks 展示证据和 remediation actions。
- 重新验收按钮 loading/error 状态。

### 10.4 Packaging

- version 信息读取测试。
- Electron/Tauri 构建说明不含过期命令。
- HTTP smoke 能验证 `/health` 和 `/changes`。

## 十一、交付切分

### Phase 1：验收模型与服务

- Core 增加 AcceptanceReport 类型和归约 helper。
- Server 增加 MigrationAcceptanceService。
- GovernedMigrationService 在 completed 后触发验收。

### Phase 2：API 与 UI

- 增加 acceptance 查询和重新运行 API。
- 迁移页展示验收状态和详情。
- 最近变更列表展示验收 pill。

### Phase 3：分发基础校验

- README 补充分发校验步骤。
- 增加简单版本/运行形态读取接口或 CLI 输出。
- 增加安装后 smoke checklist。

## 十二、验收标准

- 执行迁移后 ChangeRecord 包含 `acceptance` 字段。
- 目标平台识别到资源且必配配置满足时，acceptance.status 为 `passed`。
- 目标平台未识别到资源时，acceptance.status 为 `failed`。
- 必配配置缺失时，acceptance.status 为 `warning`。
- 验收报告不包含明文 secret。
- `/changes`、`/changes/:id`、迁移执行返回值都能看到 acceptance 摘要。
- 回滚入口仍可用，且不会被验收失败自动触发。
- 分发文档能指导用户区分 arm64/x64/universal 包，并完成安装后基础 smoke。
