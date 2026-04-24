# AI Platform Manager UI Refresh Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将当前 AI Platform Manager 页面升级为三段式开发者工作台，让平台、资源、详情和 Apply 操作区的关系更清晰，同时保留现有功能与真实数据接入。

**Architecture:** 本次改动只调整 `packages/web` 的布局、组件职责和视觉层级，不扩新业务能力。页面会重构为左侧平台导航、中间资源浏览、右侧详情与 Apply 操作区三栏结构，并强化空状态、状态标签和 Apply 面板反馈。

**Tech Stack:** `React`, `TypeScript`, `Vite`, `CSS`

---

## File Structure

- Modify: `packages/web/src/app.tsx`
- Modify: `packages/web/src/lib/api.ts`
- Modify: `packages/web/src/components/platform-list.tsx`
- Modify: `packages/web/src/components/platform-tabs.tsx`
- Modify: `packages/web/src/components/platform-details.tsx`
- Modify: `packages/web/src/components/apply-plan-panel.tsx`
- Modify: `packages/web/src/styles.css`
- Create: `packages/web/src/components/resource-list.tsx`
- Create: `packages/web/src/components/detail-empty-state.tsx`

## Task 1: 重构页面为三段式工作台布局

**Files:**
- Modify: `packages/web/src/app.tsx`
- Modify: `packages/web/src/styles.css`

- [ ] **Step 1: 在 `app.tsx` 中重排页面结构**

将当前双段式布局改成：

```tsx
<main className="workspace">
  <header className="topbar">{/* title + selected platform summary */}</header>
  <section className="workspace-grid">
    <aside className="platform-column">{/* platform list */}</aside>
    <section className="resource-column">{/* tabs + resource list */}</section>
    <section className="detail-column">{/* details + apply */}</section>
  </section>
</main>
```

- [ ] **Step 2: 在 `styles.css` 中定义三栏网格**

```css
.workspace {
  min-height: 100vh;
  padding: 20px;
  background: linear-gradient(180deg, #eef2f7 0%, #f8fafc 100%);
}

.workspace-grid {
  display: grid;
  grid-template-columns: 280px 360px 1fr;
  gap: 16px;
}
```

- [ ] **Step 3: 为窄屏添加收敛布局**

```css
@media (max-width: 1100px) {
  .workspace-grid {
    grid-template-columns: 1fr;
  }
}
```

- [ ] **Step 4: 运行前端类型检查**

Run:

```bash
pnpm --filter @ai-platform-manager/web typecheck
```

Expected:

```text
Exit code 0
```

## Task 2: 将平台列表升级为“导航卡片”

**Files:**
- Modify: `packages/web/src/components/platform-list.tsx`
- Modify: `packages/web/src/styles.css`

- [ ] **Step 1: 平台卡片增加能力摘要和来源摘要**

```tsx
<div className="platform-card-meta">
  <span>{platform.supportedCapabilities.join(" / ")}</span>
  <span>{platform.configLocations.length} config locations</span>
</div>
```

- [ ] **Step 2: 平台选中态改成整卡高亮**

```css
.platform-card-active {
  border-color: #2563eb;
  background: linear-gradient(180deg, #eff6ff 0%, #dbeafe 100%);
  box-shadow: 0 8px 24px rgba(37, 99, 235, 0.12);
}
```

- [ ] **Step 3: 将安装状态做成更明显的标签**

```tsx
<span className={`status-pill status-${platform.status}`}>{platform.status}</span>
```

## Task 3: 抽出中栏资源浏览区

**Files:**
- Create: `packages/web/src/components/resource-list.tsx`
- Modify: `packages/web/src/app.tsx`
- Modify: `packages/web/src/components/platform-tabs.tsx`
- Modify: `packages/web/src/styles.css`

- [ ] **Step 1: 新建 `resource-list.tsx`**

```tsx
import type { ConfigEntry, ExtensionItem, Platform } from "@ai-platform-manager/core";
import type { TabKey } from "../lib/api";

interface ResourceListProps {
  platform: Platform | null;
  activeTab: TabKey;
  items: ExtensionItem[];
  config: ConfigEntry[];
  loading: boolean;
  error: string | null;
  selectedResourceId: string | null;
  onSelectResource: (id: string | null) => void;
}
```

- [ ] **Step 2: 资源列表项显示主标题 + 辅助信息**

```tsx
<button className={selected ? "resource-item resource-item-active" : "resource-item"}>
  <strong>{title}</strong>
  <span className="resource-subtitle">{subtitle}</span>
</button>
```

- [ ] **Step 3: tabs 区域固定在资源列顶部**

```tsx
<section className="panel resource-panel">
  <PlatformTabs activeTab={activeTab} onChange={setActiveTab} />
  <ResourceList ... />
</section>
```

## Task 4: 让右栏只负责详情与 Apply

**Files:**
- Modify: `packages/web/src/components/platform-details.tsx`
- Modify: `packages/web/src/components/apply-plan-panel.tsx`
- Create: `packages/web/src/components/detail-empty-state.tsx`

- [ ] **Step 1: 平台详情组件改成“选中资源详情”**

当有选中资源时展示该资源详情；没有选中资源时展示空状态说明。

```tsx
if (!selectedResource) {
  return <DetailEmptyState platform={platform} activeTab={activeTab} />;
}
```

- [ ] **Step 2: 新建 `detail-empty-state.tsx`**

```tsx
export function DetailEmptyState(...) {
  return (
    <section className="panel">
      <h2 className="section-title">Details</h2>
      <p className="muted">Select an item from the middle column to inspect it.</p>
    </section>
  );
}
```

- [ ] **Step 3: Apply 区视觉上固定在详情区下方**

```tsx
<section className="detail-column">
  <PlatformDetails ... />
  <ApplyPlanPanel ... />
</section>
```

## Task 5: 优化空状态与错误状态文案

**Files:**
- Modify: `packages/web/src/components/resource-list.tsx`
- Modify: `packages/web/src/components/platform-details.tsx`
- Modify: `packages/web/src/styles.css`

- [ ] **Step 1: 为空状态区分“暂无真实来源”和“当前机器未发现资源”**

```tsx
const emptyMessage =
  platform?.id === "cursor" && activeTab !== "config"
    ? "Cursor currently exposes Config from a real local source, but no stable local source is wired for this resource type yet."
    : `No ${activeTab} found on this machine.`;
```

- [ ] **Step 2: 错误状态统一渲染成卡片**

```tsx
<section className="panel error-panel">
  <h2 className="section-title">Load Failed</h2>
  <p>{error}</p>
</section>
```

## Task 6: 强化 Apply 区的信息层级

**Files:**
- Modify: `packages/web/src/components/apply-plan-panel.tsx`
- Modify: `packages/web/src/styles.css`

- [ ] **Step 1: 将 Apply 区拆成三块**

```tsx
<div className="apply-block">{/* current target */}</div>
<div className="apply-block">{/* current plan */}</div>
<div className="apply-block">{/* apply result */}</div>
```

- [ ] **Step 2: 按状态强化结果标签**

```css
.status-success {
  background: #dcfce7;
  color: #166534;
}

.status-failed {
  background: #fee2e2;
  color: #991b1b;
}
```

- [ ] **Step 3: 按钮主次更清楚**

```css
.primary-button {
  background: #2563eb;
  color: #fff;
}

.secondary-button {
  background: #fff;
  color: #111827;
}
```

## Task 7: 清理 API 层与 UI 层边界

**Files:**
- Modify: `packages/web/src/lib/api.ts`
- Modify: `packages/web/src/components/platform-tabs.tsx`

- [ ] **Step 1: 将 `TabKey` 从 API 层移到 UI 侧**

```tsx
export type TabKey = "skills" | "mcps" | "config";
```

- [ ] **Step 2: 让 API 模块只负责 HTTP 调用和共享数据类型**

```ts
import type {
  ApplyPlan,
  ApplyResult,
  BuildApplyPlanInput,
  ConfigEntry,
  ExtensionItem,
  ExtensionKind,
  Platform,
} from "@ai-platform-manager/core";
```

- [ ] **Step 3: 运行前端 build 验证**

Run:

```bash
pnpm --filter @ai-platform-manager/web build
```

Expected:

```text
✓ built
```

## Task 8: 做一次联调检查

**Files:**
- Modify: `README.md`

- [ ] **Step 1: 启动 server**

Run:

```bash
pnpm --filter @ai-platform-manager/server dev
```

- [ ] **Step 2: 启动 web**

Run:

```bash
pnpm --filter @ai-platform-manager/web dev
```

- [ ] **Step 3: 手动检查页面**

Checklist:

```text
1. 左栏能清楚区分三个平台
2. 中栏可以切 Skills / MCPs / Config
3. 右栏可以显示选中项详情
4. Cursor 空状态不再像“拉取失败”
5. Apply 区与详情区关系更自然
6. Cursor 的 preview/apply 仍可用
```

- [ ] **Step 4: 补充 README 中的 UI 说明**

```md
## UI

- Left: platform navigation
- Middle: resource browser
- Right: detail + apply
```

## Self-Review

### Spec coverage

- 三段式工作台布局：Task 1
- 平台导航卡片：Task 2
- 中栏资源浏览：Task 3
- 右栏详情与 Apply：Task 4、Task 6
- 空状态和错误状态：Task 5
- API/UI 层边界清理：Task 7
- 联调验证：Task 8

### Placeholder scan

- 所有任务都给出了明确文件、命令和最小代码形状
- 未使用 `TODO` / `TBD` / “类似前面处理” 这类占位描述

### Type consistency

- 共享类型统一来自 `@ai-platform-manager/core`
- UI 仅保留 `TabKey` 这类页面本地状态类型
