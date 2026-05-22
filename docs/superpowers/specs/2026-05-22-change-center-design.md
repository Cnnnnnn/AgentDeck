# AgentDeck 配置变更中心 V1 设计

## 一、背景

AgentDeck 当前已经具备平台扫描、资源体检、Resource Graph、跨平台迁移预览和迁移执行能力。迁移执行会返回 `changedFiles`，但还没有统一的变更记录、执行前备份和回滚入口。

这导致用户在执行迁移前仍然缺少一个关键安全承诺：如果写入结果不符合预期，能不能知道改了什么、备份在哪里、是否可以恢复。

配置变更中心 V1 的目标是先把“迁移写入”纳入可审计、可备份、可回滚的变更体系。后续配置补全、批量 apply、插件安装等写入动作都可以复用这套底座。

## 二、范围

### 2.1 V1 覆盖

V1 只接管跨平台迁移写入：

- Skill 迁移。
- MCP 迁移。
- 插件迁移时产生的可迁移子资源写入，仍然按实际子资源的 Skill/MCP 迁移处理。

迁移预览仍然使用现有 `MigrationPlan`，迁移执行仍然走当前平台适配器的 `migrate()` 能力，但执行前后由变更中心包一层治理逻辑。

### 2.2 V1 不覆盖

V1 不做以下能力：

- 不接管配置补全写入。
- 不在 UI 中录入或持久化真实 secret。
- 不自动清理历史备份。
- 不做云同步或团队审计。
- 不对迁移之外的 `apply` 路由做强制接管。

这些能力可以在 V2 之后逐步接入。

## 三、核心决策

### 3.1 备份位置

备份统一写入应用管理目录：

```text
~/.agentdeck/backups/<changeId>/
```

不在原配置文件旁写 `.bak` 文件，避免污染 Cursor、Codex、WorkBuddy 等平台目录。

### 3.2 变更记录位置

每次变更生成一份 JSON 记录：

```text
~/.agentdeck/changes/<changeId>.json
```

变更记录永久保留，第一版不自动清理。

### 3.3 回滚策略

只允许回滚状态为 `completed` 且存在备份映射的变更。

回滚逻辑为：

1. 读取 `~/.agentdeck/changes/<changeId>.json`。
2. 校验变更状态是否允许回滚。
3. 逐个读取 `backupFiles` 映射。
4. 将备份内容恢复到原路径。
5. 写入回滚结果状态。

V1 采用文件级恢复，不做行级 merge。原因是配置文件可能被平台或用户继续修改，V1 优先保证明确、可解释、可审计。

## 四、数据模型

### 4.1 `ChangeRecord`

```ts
interface ChangeRecord {
  id: string;
  type: "migration";
  status: "pending" | "completed" | "failed" | "rolled_back";
  createdAt: string;
  completedAt?: string;
  rolledBackAt?: string;
  sourcePlatform: string;
  targetPlatform: string;
  resources: ChangeResource[];
  plannedFiles: {
    create: string[];
    modify: string[];
  };
  changedFiles: string[];
  backupFiles: BackupFileRecord[];
  error?: string;
}
```

### 4.2 `ChangeResource`

```ts
interface ChangeResource {
  kind: "skill" | "mcp";
  id: string;
  name?: string;
}
```

插件迁移本体不直接进入 `ChangeResource`，只记录实际迁移的子资源。

### 4.3 `BackupFileRecord`

```ts
interface BackupFileRecord {
  originalPath: string;
  backupPath?: string;
  existedBefore: boolean;
  sha256Before?: string;
  sha256After?: string;
}
```

`existedBefore=false` 表示该文件是迁移新增文件，此时 `backupPath` 可以为空。回滚时应删除原路径文件，而不是恢复空内容。

## 五、核心流程

### 5.1 生成变更计划

用户点击“生成预览”时，继续生成现有 `MigrationPlan`。

UI 在预览中展示：

- 将创建的文件。
- 将修改的文件。
- 冲突和 warning。
- 相关健康诊断。
- 依赖闭包。

此阶段不创建 `ChangeRecord`，因为用户可能只是查看预览。

### 5.2 执行迁移

用户点击“执行迁移”后：

1. Server 生成 `changeId`。
2. Server 聚合所有 MigrationRequest 对应的 MigrationPlan。
3. Server 收集 `filesToModify` 和可能被覆盖的目标文件。
4. Server 在 `~/.agentdeck/backups/<changeId>/` 写入备份。
5. Server 写入 `pending` 状态的 ChangeRecord。
6. Server 调用现有 `platformManager.migrate()` 执行真实写入。
7. Server 记录实际 `changedFiles`、`completedAt`、`sha256After`。
8. Server 将 ChangeRecord 更新为 `completed`。

如果迁移失败：

1. 记录错误信息。
2. ChangeRecord 更新为 `failed`。
3. 不自动回滚，避免覆盖部分成功写入后的用户后续操作。
4. UI 提示用户可以查看备份路径和失败原因。

### 5.3 回滚变更

用户在 UI 点击“回滚”时：

1. Server 校验 `changeId` 对应记录存在。
2. Server 校验状态为 `completed`。
3. Server 根据 `backupFiles` 恢复文件。
4. 对 `existedBefore=false` 的新增文件执行删除。
5. Server 将 ChangeRecord 更新为 `rolled_back`。

回滚失败时记录错误并保持原状态，避免误标记。

## 六、API 设计

### 6.1 查询变更记录

```http
GET /changes?limit=20
```

返回最近变更记录摘要。

### 6.2 查询变更详情

```http
GET /changes/:id
```

返回完整 `ChangeRecord`。

### 6.3 执行受治理迁移

```http
POST /changes/migrations/apply
```

请求体：

```ts
interface GovernedMigrationApplyRequest {
  requests: MigrationRequest[];
}
```

返回：

```ts
interface GovernedMigrationApplyResult {
  change: ChangeRecord;
  results: MigrationResult[];
}
```

### 6.4 回滚变更

```http
POST /changes/:id/rollback
```

返回更新后的 `ChangeRecord`。

所有写接口继续沿用当前本地 session token 和 Origin 限制，不能放宽现有安全边界。

## 七、Core / Server 边界

### 7.1 Core

Core 新增纯类型和变更记录辅助逻辑：

- `ChangeRecord` 类型。
- `ChangeResource` 类型。
- `BackupFileRecord` 类型。
- 变更状态判断函数，例如 `canRollbackChange(record)`。

Core 不直接读写文件系统。

### 7.2 Server

Server 负责本机文件治理：

- 创建 `~/.agentdeck` 目录。
- 创建备份目录。
- 读写 change JSON。
- 调用 `platformManager.buildMigrationPlan()` 和 `platformManager.migrate()`。
- 提供 HTTP 路由。

### 7.3 Adapter

V1 不要求改 Adapter 接口。

Server 通过迁移 plan 的 `filesToModify` 和结果 `changedFiles` 做备份和记录。若后续发现某些 adapter 无法准确暴露文件路径，再在 V2 增加更强的 adapter contract。

## 八、UI 设计

V1 不新建完整独立页面，先嵌入 `迁移接入` 页。

迁移页新增区域：

1. 最近变更
   - 显示最近 10 条 migration change。
   - 显示状态、目标平台、资源数量、时间。
   - completed 状态显示“回滚”按钮。

2. 执行结果
   - 显示本次 `changeId`。
   - 显示 changedFiles。
   - 显示 backupFiles。
   - 失败时显示错误和备份状态。

3. 回滚确认
   - 点击回滚前弹出确认。
   - 文案明确说明“回滚会按备份恢复文件，可能覆盖回滚后用户手动修改的内容”。

后续 V2 可以把这些内容独立成 `变更中心` 页面。

## 九、安全与隐私

1. ChangeRecord 不保存 `valueRaw`。
2. 备份文件可能包含用户真实 token，因此只保存在本机 `~/.agentdeck/backups`。
3. API 不提供直接下载全部备份内容的接口。
4. 回滚接口必须要求 session token。
5. UI 中展示备份路径，不展示备份文件内容。
6. 日志中不得打印备份文件内容。

## 十、测试策略

### 10.1 单元测试

- `canRollbackChange()` 状态判断。
- 新增文件回滚应删除文件。
- 已存在文件回滚应恢复原内容。
- failed 变更不能回滚。
- rolled_back 变更不能重复回滚。

### 10.2 Server 测试

- 执行迁移前创建 ChangeRecord。
- 执行迁移前创建备份。
- 成功迁移后记录 changedFiles。
- 迁移失败后记录 failed 和 error。
- 回滚成功后状态变为 rolled_back。
- 未带 session token 的写接口被拒绝。

### 10.3 Web 验证

- 迁移页显示最近变更。
- 执行迁移后显示 changeId 和备份路径。
- completed 变更显示回滚按钮。
- failed 变更不显示回滚按钮。

## 十一、验收标准

V1 完成后应满足：

1. 任意迁移执行都会生成 ChangeRecord。
2. 任意修改现有文件的迁移都会在写入前生成备份。
3. 新增文件迁移也会记录 `existedBefore=false`。
4. 用户可以从 UI 看到最近迁移变更。
5. 用户可以对 completed 迁移执行回滚。
6. 回滚后 ChangeRecord 状态为 `rolled_back`。
7. 所有 change API 不暴露 `valueRaw`。
8. 现有迁移预览能力不被破坏。

## 十二、后续扩展

V2 可接入：

- 配置补全写入。
- 平台 apply 写入。
- 变更 diff 视图。
- 备份清理策略。
- 更细粒度的三方 merge 回滚。
- 独立 `变更中心` 页面。
