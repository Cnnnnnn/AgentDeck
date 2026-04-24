# AI 配置平台管理器设计文档

## 一、概述

本文档定义 AI 配置平台管理器的 V1 设计，目标聚焦在以下四件事：

- 发现当前设备上安装了哪些 AI 开发平台
- 展示每个平台已安装的 Skills 和 MCPs
- 以统一、可读、且对敏感信息安全的方式展示平台配置
- 为后续“跨平台一键配置接入”打下基础

产品形态采用混合架构：

- 本地服务 / CLI 负责设备扫描、配置读取和配置写入
- 本地 Web UI 负责平台浏览、详情查看和接入操作

## 二、产品范围

### 2.1 V1 目标

V1 需要完成以下能力：

1. 检测当前设备是否安装了 `Cursor`、`Claude Code`、`Codex`
2. 用户选中某个平台后，可以切换查看 `Skills`、`MCPs`、`Config`
3. 配置展示采用统一模型，并默认对敏感值做脱敏处理
4. 支持第一版接入计划生成，并至少在一个平台上支持有限的一键写入能力

### 2.2 V1 非目标

以下内容不属于 V1 范围：

- 云端账号体系
- 跨设备同步
- 对任意第三方 AI 工具的完整自动识别保证
- 明文展示 secret / token / apiKey
- 所有平台上的完整冲突处理和自动修复

## 三、整体架构

系统分为三层。

### 3.1 `platform-core`

职责：

- 定义平台适配器协议
- 编排平台探测流程
- 将不同平台的原始数据标准化为统一模型
- 对敏感配置做脱敏
- 生成跨平台接入所需的变更计划

这一层不关心 UI 如何展示。

### 3.2 `platform-adapters`

每个平台对应一个独立 adapter。V1 首批支持：

- `cursor`
- `claude-code`
- `codex`

每个 adapter 负责：

- 判断平台是否已安装
- 收集安装证据
- 定位配置目录和配置文件
- 枚举 Skills
- 枚举 MCPs
- 读取平台配置
- 生成 Apply Plan
- 执行受支持的配置写入

### 3.3 `manager-ui`

本地 Web 管理台负责：

- 展示平台列表
- 允许用户选中平台
- 在 `Skills`、`MCPs`、`Config` 之间切换
- 展示脱敏后的配置详情
- 预览 Apply Plan
- 展示执行结果和错误状态

UI 不直接操作本地配置文件，只通过本地服务 API 获取数据和触发操作。

## 四、平台适配策略

V1 采用“插件式 adapter 架构”。

采用这个方案的原因：

- 比纯规则驱动更清晰，边界更稳定
- 更适合后续逐步扩展更多平台
- 更利于测试、回归和单平台独立维护
- 能避免后期堆积大量 if/else 分支逻辑

对于未完整支持的平台，系统可以在 UI 中标记为：

- `unsupported`
- `coming_soon`
- `partial_supported`

这样既保留扩展空间，也不会在 V1 里过度承诺识别准确性。

## 五、核心数据模型

### 5.1 `Platform`

表示一个被发现的平台实例。

建议字段：

- `id`
- `name`
- `status`
- `installEvidence`
- `configLocations`
- `supportedCapabilities`

其中 `status` 建议支持以下值：

- `installed`
- `not_installed`
- `partial_supported`
- `unsupported`

### 5.2 `ExtensionItem`

统一表示一个 Skill 或 MCP。

建议字段：

- `id`
- `kind`
- `name`
- `source`
- `location`
- `enabled`
- `rawConfigRef`

统一结构可以减少前端在 `Skills` 和 `MCPs` 两个视图中的重复逻辑。

### 5.3 `ConfigEntry`

表示一个可展示的配置项。

建议字段：

- `key`
- `valuePreview`
- `valueSource`
- `isSecret`
- `secretType`
- `originFile`

默认不返回 secret 明文，只返回脱敏后的预览值。

### 5.4 `ApplyPlan`

表示一次接入前的配置变更计划。

建议字段：

- `targetPlatform`
- `operationType`
- `filesToCreate`
- `filesToModify`
- `envToAdd`
- `conflicts`
- `warnings`

这样用户可以在真正写入之前先看到将发生什么变更。

## 六、探测与展示流程

### 6.1 启动流程

系统启动时，先对以下平台执行安装探测：

- `Cursor`
- `Claude Code`
- `Codex`

探测证据可以包括：

- 已知二进制路径
- 已知配置目录
- 已知配置文件
- 已知 skill 或 MCP 目录

### 6.2 懒加载详情

系统启动时不应深度扫描所有平台目录。

推荐流程如下：

1. 启动时只返回平台列表和安装证据
2. 用户选中某个平台后，再触发该平台的详情扫描
3. UI 再根据当前 tab 分别请求 `Skills`、`MCPs`、`Config`

这样可以减少启动时延迟，也避免无意义的全量扫描。

### 6.3 分 tab 展示

平台详情页提供三个主视图：

- `Skills`
- `MCPs`
- `Config`

前端应尽量复用统一的列表和详情组件模式。

## 七、敏感信息处理

所有敏感配置项在返回到 UI 前必须先脱敏。

敏感字段通常包含以下关键词：

- `apiKey`
- `token`
- `secret`
- `password`
- `accessKey`

脱敏展示示例：

- `sk-****abcd`
- `****`
- `通过环境变量注入`

V1 不提供明文 reveal 能力。即使配置值存在，也只展示脱敏后的可读预览和来源信息。

## 八、Apply Plan 与一键接入

V1 中，配置写入必须采用两阶段流程：

1. 先生成 `ApplyPlan`
2. 用户确认后再执行写入

这样可以避免“盲写配置”，并让用户提前看到：

- 哪些文件会被创建
- 哪些文件会被修改
- 会新增哪些环境变量
- 存在哪些冲突和风险提示

V1 的写入能力刻意收敛：

- 至少在一个受支持平台上打通真实的预览到写入流程
- 对高风险或暂未完成的平台，只返回预览计划和说明，不直接自动写入

## 九、用户界面设计

### 9.1 主要页面

V1 至少包含以下页面或区域：

1. 平台总览页
2. 平台详情页
3. Apply Plan 预览面板
4. 执行结果面板

### 9.2 平台总览页

每个平台卡片建议展示：

- 平台名称
- 安装状态
- 支持等级
- 关键安装证据摘要

### 9.3 平台详情页

用户进入平台后，可以：

- 在 `Skills`、`MCPs`、`Config` 之间切换
- 查看条目详情和来源路径
- 查看脱敏后的配置项
- 发起接入计划生成

### 9.4 错误与降级体验

产品不能静默失败。

对于不支持、部分支持或扫描不完整的情况，必须明确展示：

- 已发现了什么
- 哪一步无法解析
- 原因属于“不支持 / 文件缺失 / 解析失败 / 权限问题”中的哪一类

## 十、技术选型

推荐技术栈如下：

- 本地服务：`Node.js + TypeScript + Fastify`
- Web UI：`React + Vite + TypeScript`
- 配置解析层：统一支持 `json`、`jsonc`、`yaml`、`toml`、`.env`

这样做的好处：

- 本地服务和前端可以共享类型定义
- 文件系统访问、路径探测、子进程调用都比较顺手
- 本地管理台场景下开发效率高，后续是否包装成桌面应用也保留空间

## 十一、平台适配器接口

建议统一的 adapter 接口如下：

```ts
export interface PlatformAdapter {
  id: string;
  detect(): Promise<Platform>;
  getOverview(): Promise<Platform>;
  listItems(kind: "skill" | "mcp"): Promise<ExtensionItem[]>;
  getConfig(): Promise<ConfigEntry[]>;
  buildApplyPlan(input: BuildApplyPlanInput): Promise<ApplyPlan>;
  apply(plan: ApplyPlan): Promise<ApplyResult>;
}
```

这样做的目的，是让系统核心和 UI 都只依赖统一协议，而不依赖某个平台的具体配置布局。

## 十二、实施阶段

### 12.1 第一阶段：项目骨架

建立以下基础模块：

- `core`
- `adapters`
- `server`
- `web`

阶段目标：

- 打通“平台扫描 -> API -> UI 平台列表”的最小闭环

### 12.2 第二阶段：平台发现

实现以下平台的 `detect()`：

- `Cursor`
- `Claude Code`
- `Codex`

阶段目标：

- 在首页稳定展示安装状态和证据

### 12.3 第三阶段：平台详情

实现：

- `Skills`
- `MCPs`
- `Config`

阶段目标：

- 支持只读查看、统一建模和敏感信息脱敏

### 12.4 第四阶段：一键接入基础能力

实现：

- `buildApplyPlan`
- 有限的 `apply`

阶段目标：

- 至少在一个平台上打通“预览 -> 确认 -> 写入 -> 返回结果”
- 对暂不支持自动写入的平台进行优雅降级

## 十三、验收标准

V1 完成的标准如下：

1. 在目标开发机上，能正确识别 `Cursor`、`Claude Code`、`Codex` 是否已安装
2. 每个受支持平台至少能展示一类真实的 `Skills` 或 `MCPs` 来源
3. UI 支持 `Skills`、`MCPs`、`Config` 三类视图切换
4. 敏感配置默认脱敏展示
5. 至少一个受支持平台成功完成一次“预览 -> 写入 -> 反馈结果”流程
6. 对不支持或信息不完整的平台，能返回明确、可行动的错误信息，而不是静默失败

## 十四、风险与约束

### 14.1 约束

- 各个平台本地配置约定未来可能变化
- 部分平台可能没有稳定的公开配置格式
- 环境变量来源可能分散在多个 shell、配置文件或应用专属目录中

### 14.2 风险

- 过早抽象，导致设计只适合前三个平台
- 低估平台之间配置布局差异
- 调试视图中暴露过多敏感细节
- 在安装探测还不稳定时就过早扩大自动写入范围

## 十五、结论与推荐

推荐的 V1 方案是：

- 采用插件式平台 adapter 架构
- 使用本地 Node/TypeScript 服务配合 Web UI
- 首批稳定支持 `Cursor`、`Claude Code`、`Codex`
- 产品行为以“先读后写”为核心，默认安全展示配置
- 所有写入操作先生成 Apply Plan，再执行实际变更

这是当前阶段最小、最稳、同时又能支撑未来“跨平台一键配置接入”目标的版本。
