# AI Platform Manager Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 构建一个本地 AI 配置平台管理器 V1，支持发现 `Cursor`、`Claude Code`、`Codex`，查看 `Skills` / `MCPs` / `Config`，并为至少一个平台提供预览后执行的基础接入能力。

**Architecture:** 项目采用 `Node.js + TypeScript` 的本地服务层与 `React + Vite + TypeScript` 的本地 Web UI 分层架构。核心能力通过统一 adapter 接口封装平台探测、详情枚举、配置脱敏和 apply-plan 生成，前端只通过 HTTP API 访问这些能力。

**Tech Stack:** `pnpm`, `TypeScript`, `Fastify`, `Vitest`, `React`, `Vite`, `@tanstack/react-query`, `zod`

---

## File Structure

### Root

- Create: `package.json`
- Create: `pnpm-workspace.yaml`
- Create: `tsconfig.base.json`
- Create: `.gitignore`
- Create: `.editorconfig`

### Packages

- Create: `packages/core/package.json`
- Create: `packages/core/tsconfig.json`
- Create: `packages/core/src/types.ts`
- Create: `packages/core/src/contracts/platform-adapter.ts`
- Create: `packages/core/src/masking/mask-secret.ts`
- Create: `packages/core/src/fs/file-exists.ts`
- Create: `packages/core/src/platforms/platform-manager.ts`
- Create: `packages/core/src/index.ts`

- Create: `packages/adapters/package.json`
- Create: `packages/adapters/tsconfig.json`
- Create: `packages/adapters/src/shared/detect-binary.ts`
- Create: `packages/adapters/src/shared/detect-path.ts`
- Create: `packages/adapters/src/shared/read-json-safe.ts`
- Create: `packages/adapters/src/cursor-adapter.ts`
- Create: `packages/adapters/src/claude-code-adapter.ts`
- Create: `packages/adapters/src/codex-adapter.ts`
- Create: `packages/adapters/src/index.ts`

- Create: `packages/server/package.json`
- Create: `packages/server/tsconfig.json`
- Create: `packages/server/src/app.ts`
- Create: `packages/server/src/routes/platforms.ts`
- Create: `packages/server/src/routes/platform-details.ts`
- Create: `packages/server/src/routes/platform-apply.ts`
- Create: `packages/server/src/index.ts`

- Create: `packages/web/package.json`
- Create: `packages/web/tsconfig.json`
- Create: `packages/web/vite.config.ts`
- Create: `packages/web/index.html`
- Create: `packages/web/src/main.tsx`
- Create: `packages/web/src/app.tsx`
- Create: `packages/web/src/lib/api.ts`
- Create: `packages/web/src/components/platform-list.tsx`
- Create: `packages/web/src/components/platform-tabs.tsx`
- Create: `packages/web/src/components/platform-details.tsx`
- Create: `packages/web/src/components/apply-plan-panel.tsx`
- Create: `packages/web/src/styles.css`

### Tests

- Create: `packages/core/src/masking/mask-secret.test.ts`
- Create: `packages/core/src/platforms/platform-manager.test.ts`
- Create: `packages/adapters/src/cursor-adapter.test.ts`
- Create: `packages/server/src/routes/platforms.test.ts`

## Task 1: 初始化仓库与 Monorepo 骨架

**Files:**
- Create: `package.json`
- Create: `pnpm-workspace.yaml`
- Create: `tsconfig.base.json`
- Create: `.gitignore`
- Create: `.editorconfig`

- [ ] **Step 1: 初始化 git 仓库**

Run:

```bash
git init
```

Expected:

```text
Initialized empty Git repository
```

- [ ] **Step 2: 写入根目录 `package.json`**

```json
{
  "name": "ai-platform-manager",
  "private": true,
  "version": "0.1.0",
  "packageManager": "pnpm@10.0.0",
  "scripts": {
    "dev": "pnpm --parallel --filter @ai-platform-manager/server --filter @ai-platform-manager/web dev",
    "build": "pnpm -r build",
    "test": "pnpm -r test",
    "typecheck": "pnpm -r typecheck"
  }
}
```

- [ ] **Step 3: 写入 `pnpm-workspace.yaml`**

```yaml
packages:
  - packages/*
```

- [ ] **Step 4: 写入 `tsconfig.base.json`**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "resolveJsonModule": true,
    "forceConsistentCasingInFileNames": true
  }
}
```

- [ ] **Step 5: 写入 `.gitignore`**

```gitignore
node_modules
dist
.DS_Store
.omx
.superpowers
coverage
```

- [ ] **Step 6: 安装根依赖并校验 workspace**

Run:

```bash
pnpm install
```

Expected:

```text
Packages: +0
Done in
```

- [ ] **Step 7: 提交骨架初始化**

```bash
git add package.json pnpm-workspace.yaml tsconfig.base.json .gitignore .editorconfig
git commit -m "Establish a workspace foundation for the local AI platform manager

Constraint: Project starts from an empty directory and needs a stable multi-package base
Rejected: Single-package app | would blur service, UI, and adapter boundaries too early
Confidence: high
Scope-risk: narrow
Directive: Keep package boundaries aligned with runtime responsibilities
Tested: pnpm install
Not-tested: package-level builds before scaffolds exist"
```

## Task 2: 搭建 `core` 包与统一类型

**Files:**
- Create: `packages/core/package.json`
- Create: `packages/core/tsconfig.json`
- Create: `packages/core/src/types.ts`
- Create: `packages/core/src/contracts/platform-adapter.ts`
- Create: `packages/core/src/index.ts`
- Test: `packages/core/src/platforms/platform-manager.test.ts`

- [ ] **Step 1: 创建 `packages/core/package.json`**

```json
{
  "name": "@ai-platform-manager/core",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "main": "dist/index.js",
  "types": "dist/index.d.ts",
  "scripts": {
    "build": "tsc -p tsconfig.json",
    "test": "vitest run",
    "typecheck": "tsc -p tsconfig.json --noEmit"
  },
  "devDependencies": {
    "typescript": "^5.9.0",
    "vitest": "^3.1.0"
  }
}
```

- [ ] **Step 2: 写入 `packages/core/src/types.ts`**

```ts
export type PlatformStatus =
  | "installed"
  | "not_installed"
  | "partial_supported"
  | "unsupported";

export type ExtensionKind = "skill" | "mcp";

export interface Platform {
  id: string;
  name: string;
  status: PlatformStatus;
  installEvidence: string[];
  configLocations: string[];
  supportedCapabilities: Array<"skills" | "mcps" | "config" | "apply">;
}

export interface ExtensionItem {
  id: string;
  kind: ExtensionKind;
  name: string;
  source: string;
  location: string;
  enabled: boolean;
  rawConfigRef?: string;
}

export interface ConfigEntry {
  key: string;
  valuePreview: string;
  valueSource: string;
  isSecret: boolean;
  secretType?: string;
  originFile: string;
}

export interface ApplyPlan {
  targetPlatform: string;
  operationType: "install_skill" | "install_mcp" | "set_env";
  filesToCreate: string[];
  filesToModify: string[];
  envToAdd: Array<{ key: string; valuePreview: string }>;
  conflicts: string[];
  warnings: string[];
}

export interface ApplyResult {
  success: boolean;
  summary: string;
  changedFiles: string[];
}
```

- [ ] **Step 3: 写入 `platform-adapter` 契约**

```ts
import type {
  ApplyPlan,
  ApplyResult,
  ConfigEntry,
  ExtensionItem,
  ExtensionKind,
  Platform,
} from "../types";

export interface BuildApplyPlanInput {
  itemName: string;
  kind: ExtensionKind;
}

export interface PlatformAdapter {
  id: string;
  detect(): Promise<Platform>;
  getOverview(): Promise<Platform>;
  listItems(kind: ExtensionKind): Promise<ExtensionItem[]>;
  getConfig(): Promise<ConfigEntry[]>;
  buildApplyPlan(input: BuildApplyPlanInput): Promise<ApplyPlan>;
  apply(plan: ApplyPlan): Promise<ApplyResult>;
}
```

- [ ] **Step 4: 运行类型检查**

Run:

```bash
pnpm --filter @ai-platform-manager/core typecheck
```

Expected:

```text
Exit code 0
```

- [ ] **Step 5: 提交 core 契约层**

```bash
git add packages/core
git commit -m "Define the shared platform contract before adapter work

Constraint: Service, adapters, and UI must share one stable data model
Rejected: Let each layer define its own types | would cause drift immediately
Confidence: high
Scope-risk: narrow
Directive: Add new platform fields in core first, then adapt downstream consumers
Tested: pnpm --filter @ai-platform-manager/core typecheck
Not-tested: runtime behavior before manager implementation"
```

## Task 3: 先锁定配置脱敏行为

**Files:**
- Create: `packages/core/src/masking/mask-secret.ts`
- Create: `packages/core/src/masking/mask-secret.test.ts`

- [ ] **Step 1: 写失败测试**

```ts
import { describe, expect, it } from "vitest";
import { maskSecret } from "./mask-secret";

describe("maskSecret", () => {
  it("masks api keys while preserving a small tail", () => {
    expect(maskSecret("OPENAI_API_KEY", "sk-1234567890abcd")).toBe("sk-****abcd");
  });

  it("returns generic stars for short secrets", () => {
    expect(maskSecret("TOKEN", "abcd")).toBe("****");
  });

  it("returns original text for non secret keys", () => {
    expect(maskSecret("MODE", "development")).toBe("development");
  });
});
```

- [ ] **Step 2: 运行测试确保失败**

Run:

```bash
pnpm --filter @ai-platform-manager/core test -- mask-secret
```

Expected:

```text
FAIL
```

- [ ] **Step 3: 写最小实现**

```ts
const SECRET_PATTERNS = [/api[-_]?key/i, /token/i, /secret/i, /password/i, /access[-_]?key/i];

export function maskSecret(key: string, value: string): string {
  const isSecret = SECRET_PATTERNS.some((pattern) => pattern.test(key));

  if (!isSecret) {
    return value;
  }

  if (value.length <= 4) {
    return "****";
  }

  const visibleTail = value.slice(-4);
  return `${value.slice(0, 3)}****${visibleTail}`;
}
```

- [ ] **Step 4: 再跑测试确保通过**

Run:

```bash
pnpm --filter @ai-platform-manager/core test -- mask-secret
```

Expected:

```text
PASS
```

- [ ] **Step 5: 提交脱敏能力**

```bash
git add packages/core/src/masking
git commit -m "Protect secret-shaped configuration values before UI exposure

Constraint: V1 must not return raw secrets to the browser
Rejected: Mask values only in the frontend | leaves unsafe server responses
Confidence: high
Scope-risk: narrow
Directive: Any new config serialization path must call this masking layer
Tested: pnpm --filter @ai-platform-manager/core test -- mask-secret
Not-tested: mixed unicode and multiline secret formatting"
```

## Task 4: 实现平台管理器与假数据驱动主流程

**Files:**
- Create: `packages/core/src/platforms/platform-manager.ts`
- Create: `packages/core/src/platforms/platform-manager.test.ts`
- Modify: `packages/core/src/index.ts`

- [ ] **Step 1: 写管理器测试**

```ts
import { describe, expect, it, vi } from "vitest";
import { PlatformManager } from "./platform-manager";
import type { PlatformAdapter } from "../contracts/platform-adapter";

describe("PlatformManager", () => {
  it("aggregates platform overviews from adapters", async () => {
    const adapter: PlatformAdapter = {
      id: "cursor",
      detect: vi.fn().mockResolvedValue({
        id: "cursor",
        name: "Cursor",
        status: "installed",
        installEvidence: ["/Applications/Cursor.app"],
        configLocations: [],
        supportedCapabilities: ["skills", "mcps", "config"],
      }),
      getOverview: vi.fn(),
      listItems: vi.fn(),
      getConfig: vi.fn(),
      buildApplyPlan: vi.fn(),
      apply: vi.fn(),
    };

    const manager = new PlatformManager([adapter]);
    await expect(manager.listPlatforms()).resolves.toHaveLength(1);
  });
});
```

- [ ] **Step 2: 运行测试确保失败**

Run:

```bash
pnpm --filter @ai-platform-manager/core test -- platform-manager
```

Expected:

```text
FAIL
```

- [ ] **Step 3: 写实现**

```ts
import type { PlatformAdapter } from "../contracts/platform-adapter";
import type { ExtensionKind } from "../types";

export class PlatformManager {
  constructor(private readonly adapters: PlatformAdapter[]) {}

  async listPlatforms() {
    return Promise.all(this.adapters.map((adapter) => adapter.detect()));
  }

  getAdapter(id: string) {
    const adapter = this.adapters.find((item) => item.id === id);

    if (!adapter) {
      throw new Error(`Unknown platform: ${id}`);
    }

    return adapter;
  }

  async listItems(id: string, kind: ExtensionKind) {
    return this.getAdapter(id).listItems(kind);
  }

  async getConfig(id: string) {
    return this.getAdapter(id).getConfig();
  }
}
```

- [ ] **Step 4: 跑 core 测试**

Run:

```bash
pnpm --filter @ai-platform-manager/core test
```

Expected:

```text
PASS
```

- [ ] **Step 5: 提交平台编排层**

```bash
git add packages/core/src/platforms packages/core/src/index.ts
git commit -m "Create a platform manager to normalize adapter orchestration

Constraint: The server should not coordinate adapter logic directly
Rejected: Call adapters ad hoc from route handlers | would duplicate business flow
Confidence: high
Scope-risk: narrow
Directive: Keep route handlers thin and orchestration inside core
Tested: pnpm --filter @ai-platform-manager/core test
Not-tested: real filesystem-backed adapters"
```

## Task 5: 实现 Cursor adapter，先跑通真实探测

**Files:**
- Create: `packages/adapters/package.json`
- Create: `packages/adapters/tsconfig.json`
- Create: `packages/adapters/src/shared/detect-binary.ts`
- Create: `packages/adapters/src/shared/detect-path.ts`
- Create: `packages/adapters/src/shared/read-json-safe.ts`
- Create: `packages/adapters/src/cursor-adapter.ts`
- Create: `packages/adapters/src/cursor-adapter.test.ts`
- Create: `packages/adapters/src/index.ts`

- [ ] **Step 1: 写 Cursor adapter 测试**

```ts
import { describe, expect, it } from "vitest";
import { CursorAdapter } from "./cursor-adapter";

describe("CursorAdapter", () => {
  it("reports not_installed when no evidence is found", async () => {
    const adapter = new CursorAdapter({
      hasBinary: async () => false,
      hasPath: async () => false,
    });

    await expect(adapter.detect()).resolves.toMatchObject({
      id: "cursor",
      status: "not_installed",
    });
  });
});
```

- [ ] **Step 2: 运行测试确保失败**

Run:

```bash
pnpm --filter @ai-platform-manager/adapters test -- cursor-adapter
```

Expected:

```text
FAIL
```

- [ ] **Step 3: 写最小探测实现**

```ts
import type { PlatformAdapter } from "@ai-platform-manager/core";

interface CursorAdapterDeps {
  hasBinary(name: string): Promise<boolean>;
  hasPath(path: string): Promise<boolean>;
}

const DEFAULT_PATHS = [
  "/Applications/Cursor.app",
  `${process.env.HOME ?? ""}/Library/Application Support/Cursor`,
];

export class CursorAdapter implements PlatformAdapter {
  id = "cursor";

  constructor(private readonly deps: CursorAdapterDeps) {}

  async detect() {
    const evidence: string[] = [];

    if (await this.deps.hasBinary("cursor")) {
      evidence.push("binary:cursor");
    }

    for (const path of DEFAULT_PATHS) {
      if (await this.deps.hasPath(path)) {
        evidence.push(path);
      }
    }

    return {
      id: "cursor",
      name: "Cursor",
      status: evidence.length > 0 ? "installed" : "not_installed",
      installEvidence: evidence,
      configLocations: DEFAULT_PATHS,
      supportedCapabilities: ["skills", "mcps", "config", "apply"],
    };
  }

  async getOverview() {
    return this.detect();
  }

  async listItems() {
    return [];
  }

  async getConfig() {
    return [];
  }

  async buildApplyPlan() {
    return {
      targetPlatform: "cursor",
      operationType: "install_skill",
      filesToCreate: [],
      filesToModify: [],
      envToAdd: [],
      conflicts: [],
      warnings: ["Cursor apply flow not implemented yet"],
    };
  }

  async apply() {
    return {
      success: false,
      summary: "Cursor apply flow not implemented yet",
      changedFiles: [],
    };
  }
}
```

- [ ] **Step 4: 跑 adapter 测试**

Run:

```bash
pnpm --filter @ai-platform-manager/adapters test -- cursor-adapter
```

Expected:

```text
PASS
```

- [ ] **Step 5: 提交第一个真实平台 adapter**

```bash
git add packages/adapters
git commit -m "Ground the first platform integration in real Cursor install evidence

Constraint: V1 needs one adapter backed by real machine evidence instead of mocks alone
Rejected: Build all adapters with placeholders first | delays useful verification
Confidence: medium
Scope-risk: moderate
Directive: Extend this adapter incrementally and keep detection evidence explicit
Tested: pnpm --filter @ai-platform-manager/adapters test -- cursor-adapter
Not-tested: actual local Cursor installs on multiple operating systems"
```

## Task 6: 补齐 Claude Code 与 Codex adapter，并统一导出

**Files:**
- Create: `packages/adapters/src/claude-code-adapter.ts`
- Create: `packages/adapters/src/codex-adapter.ts`
- Modify: `packages/adapters/src/index.ts`

- [ ] **Step 1: 参考 Cursor 结构补齐两个 adapter**

```ts
export class ClaudeCodeAdapter extends CursorAdapter {
  override id = "claude-code";
}

export class CodexAdapter extends CursorAdapter {
  override id = "codex";
}
```

- [ ] **Step 2: 将平台名称和默认路径替换为各自平台常量**

```ts
const CLAUDE_CODE_PATHS = [
  `${process.env.HOME ?? ""}/.claude`,
  `${process.env.HOME ?? ""}/.config/claude-code`,
];

const CODEX_PATHS = [
  `${process.env.HOME ?? ""}/.codex`,
  `${process.env.HOME ?? ""}/Library/Application Support/Codex`,
];
```

- [ ] **Step 3: 跑 adapters 包测试和类型检查**

Run:

```bash
pnpm --filter @ai-platform-manager/adapters test
pnpm --filter @ai-platform-manager/adapters typecheck
```

Expected:

```text
PASS
Exit code 0
```

- [ ] **Step 4: 提交三平台探测能力**

```bash
git add packages/adapters/src
git commit -m "Expand discovery to Claude Code and Codex with shared adapter patterns

Constraint: V1 scope requires exactly three first-class platforms
Rejected: Generic adapter with platform name strings only | would hide platform-specific evidence paths
Confidence: medium
Scope-risk: moderate
Directive: Keep each platform's evidence paths explicit even when sharing helper code
Tested: pnpm --filter @ai-platform-manager/adapters test && pnpm --filter @ai-platform-manager/adapters typecheck
Not-tested: every possible install layout on end-user machines"
```

## Task 7: 搭建 Fastify 服务并暴露平台 API

**Files:**
- Create: `packages/server/package.json`
- Create: `packages/server/tsconfig.json`
- Create: `packages/server/src/app.ts`
- Create: `packages/server/src/routes/platforms.ts`
- Create: `packages/server/src/routes/platform-details.ts`
- Create: `packages/server/src/routes/platform-apply.ts`
- Create: `packages/server/src/index.ts`
- Create: `packages/server/src/routes/platforms.test.ts`

- [ ] **Step 1: 写 `/platforms` 路由测试**

```ts
import { describe, expect, it } from "vitest";
import { buildApp } from "../app";

describe("GET /platforms", () => {
  it("returns the discovered platform list", async () => {
    const app = buildApp();
    const response = await app.inject({ method: "GET", url: "/platforms" });

    expect(response.statusCode).toBe(200);
  });
});
```

- [ ] **Step 2: 运行测试确保失败**

Run:

```bash
pnpm --filter @ai-platform-manager/server test -- platforms
```

Expected:

```text
FAIL
```

- [ ] **Step 3: 写最小服务实现**

```ts
import Fastify from "fastify";

export function buildApp() {
  const app = Fastify();

  app.get("/health", async () => ({ ok: true }));
  app.get("/platforms", async () => []);

  return app;
}
```

- [ ] **Step 4: 扩展为真实 manager 注入**

```ts
app.get("/platforms", async () => {
  return platformManager.listPlatforms();
});

app.get("/platforms/:id/items", async (request) => {
  const params = request.params as { id: string };
  const query = request.query as { kind: "skill" | "mcp" };
  return platformManager.listItems(params.id, query.kind);
});

app.get("/platforms/:id/config", async (request) => {
  const params = request.params as { id: string };
  return platformManager.getConfig(params.id);
});
```

- [ ] **Step 5: 跑 server 测试和 typecheck**

Run:

```bash
pnpm --filter @ai-platform-manager/server test
pnpm --filter @ai-platform-manager/server typecheck
```

Expected:

```text
PASS
Exit code 0
```

- [ ] **Step 6: 提交本地 API 层**

```bash
git add packages/server
git commit -m "Expose local HTTP APIs for platform discovery and detail inspection

Constraint: The web UI must not access the filesystem directly
Rejected: Let the browser bundle read local config paths | impossible and unsafe in a normal web app
Confidence: high
Scope-risk: moderate
Directive: Keep Fastify routes thin and route all platform logic through the manager
Tested: pnpm --filter @ai-platform-manager/server test && pnpm --filter @ai-platform-manager/server typecheck
Not-tested: browser-to-server integration before web app exists"
```

## Task 8: 搭建 Web UI 首页和平台详情

**Files:**
- Create: `packages/web/package.json`
- Create: `packages/web/tsconfig.json`
- Create: `packages/web/vite.config.ts`
- Create: `packages/web/index.html`
- Create: `packages/web/src/main.tsx`
- Create: `packages/web/src/app.tsx`
- Create: `packages/web/src/lib/api.ts`
- Create: `packages/web/src/components/platform-list.tsx`
- Create: `packages/web/src/components/platform-tabs.tsx`
- Create: `packages/web/src/components/platform-details.tsx`
- Create: `packages/web/src/styles.css`

- [ ] **Step 1: 创建最小 API 客户端**

```ts
const API_BASE = "http://localhost:3000";

export async function getPlatforms() {
  const response = await fetch(`${API_BASE}/platforms`);
  return response.json();
}

export async function getItems(id: string, kind: "skill" | "mcp") {
  const response = await fetch(`${API_BASE}/platforms/${id}/items?kind=${kind}`);
  return response.json();
}

export async function getConfig(id: string) {
  const response = await fetch(`${API_BASE}/platforms/${id}/config`);
  return response.json();
}
```

- [ ] **Step 2: 写主应用骨架**

```tsx
import { useEffect, useState } from "react";
import { getPlatforms } from "./lib/api";

export function App() {
  const [platforms, setPlatforms] = useState([]);

  useEffect(() => {
    getPlatforms().then(setPlatforms);
  }, []);

  return (
    <main className="layout">
      <aside>{/* platform list */}</aside>
      <section>{/* detail panel */}</section>
    </main>
  );
}
```

- [ ] **Step 3: 增加平台列表、tab 切换和详情面板**

```tsx
type TabKey = "skills" | "mcps" | "config";

const tabs: Array<{ key: TabKey; label: string }> = [
  { key: "skills", label: "Skills" },
  { key: "mcps", label: "MCPs" },
  { key: "config", label: "Config" },
];
```

- [ ] **Step 4: 本地联调启动**

Run:

```bash
pnpm --filter @ai-platform-manager/server dev
pnpm --filter @ai-platform-manager/web dev
```

Expected:

```text
server listening at http://localhost:3000
VITE ready in
```

- [ ] **Step 5: 手动验证页面**

Verify:

```text
1. 页面能看到三个平台卡片
2. 点击平台后能切换 Skills / MCPs / Config
3. 未实现的数据区域显示空状态而不是报错
```

- [ ] **Step 6: 提交 V1 可见界面**

```bash
git add packages/web
git commit -m "Make platform discovery and details explorable in a local web console

Constraint: The first usable milestone is visibility, not editing power
Rejected: Delay UI until all adapter details are complete | would slow feedback on the product shape
Confidence: medium
Scope-risk: moderate
Directive: Keep UI components aligned to the shared core models instead of platform-specific shapes
Tested: pnpm --filter @ai-platform-manager/server dev and pnpm --filter @ai-platform-manager/web dev
Not-tested: automated browser tests"
```

## Task 9: 补齐真实的 Skills / MCPs / Config 枚举

**Files:**
- Modify: `packages/adapters/src/cursor-adapter.ts`
- Modify: `packages/adapters/src/claude-code-adapter.ts`
- Modify: `packages/adapters/src/codex-adapter.ts`
- Modify: `packages/core/src/masking/mask-secret.ts`

- [ ] **Step 1: 为每个平台定义首批已知目录**

```ts
const SKILL_DIRS = [
  `${process.env.HOME ?? ""}/.codex/skills`,
  `${process.env.HOME ?? ""}/.claude/skills`,
];

const MCP_FILES = [
  `${process.env.HOME ?? ""}/.codex/config.toml`,
  `${process.env.HOME ?? ""}/.claude/settings.json`,
];
```

- [ ] **Step 2: 实现 `listItems(kind)` 的文件系统扫描**

```ts
if (kind === "skill") {
  return discoveredSkillDirs.map((dir) => ({
    id: dir,
    kind: "skill",
    name: path.basename(dir),
    source: "filesystem",
    location: dir,
    enabled: true,
  }));
}
```

- [ ] **Step 3: 实现 `getConfig()` 并在返回前统一调用脱敏层**

```ts
return Object.entries(parsedConfig).map(([key, value]) => ({
  key,
  valuePreview: maskSecret(key, String(value)),
  valueSource: "config-file",
  isSecret: valuePreview !== String(value),
  originFile: configPath,
}));
```

- [ ] **Step 4: 跑 adapters、core、server 全量测试**

Run:

```bash
pnpm test
pnpm typecheck
```

Expected:

```text
PASS
Exit code 0
```

- [ ] **Step 5: 提交只读详情能力**

```bash
git add packages/core packages/adapters packages/server
git commit -m "Turn platform details into real filesystem-backed skills, MCPs, and config views

Constraint: V1 value depends on reading actual local platform state, not placeholders
Rejected: Mock detail data in the server | would break trust in the manager immediately
Confidence: medium
Scope-risk: broad
Directive: When adding a new parser, always return normalized models and masked values only
Tested: pnpm test && pnpm typecheck
Not-tested: every edge-case config format across all supported platforms"
```

## Task 10: 打通至少一个平台的 Apply Plan 与写入

**Files:**
- Modify: `packages/adapters/src/cursor-adapter.ts`
- Modify: `packages/server/src/routes/platform-apply.ts`
- Create: `packages/web/src/components/apply-plan-panel.tsx`
- Modify: `packages/web/src/app.tsx`

- [ ] **Step 1: 先为 Cursor 定义最小 Apply Plan**

```ts
async buildApplyPlan(input: BuildApplyPlanInput) {
  return {
    targetPlatform: "cursor",
    operationType: input.kind === "skill" ? "install_skill" : "install_mcp",
    filesToCreate: [],
    filesToModify: [`${process.env.HOME ?? ""}/.cursor-manager-preview.json`],
    envToAdd: [],
    conflicts: [],
    warnings: [],
  };
}
```

- [ ] **Step 2: 实现安全的最小写入目标**

```ts
async apply(plan: ApplyPlan) {
  const targetFile = `${process.env.HOME ?? ""}/.cursor-manager-preview.json`;
  await fs.writeFile(targetFile, JSON.stringify(plan, null, 2), "utf8");

  return {
    success: true,
    summary: "Preview apply file written for Cursor",
    changedFiles: [targetFile],
  };
}
```

- [ ] **Step 3: 暴露 `/platforms/:id/apply-plan` 与 `/platforms/:id/apply`**

```ts
app.post("/platforms/:id/apply-plan", async (request) => {
  const params = request.params as { id: string };
  return platformManager.getAdapter(params.id).buildApplyPlan(request.body as BuildApplyPlanInput);
});

app.post("/platforms/:id/apply", async (request) => {
  const params = request.params as { id: string };
  return platformManager.getAdapter(params.id).apply(request.body as ApplyPlan);
});
```

- [ ] **Step 4: 在 UI 中增加“预览计划”和“执行接入”**

```tsx
<button onClick={handlePreview}>预览接入计划</button>
<button onClick={handleApply} disabled={!plan}>执行接入</button>
```

- [ ] **Step 5: 手动验证完整流程**

Run:

```bash
pnpm dev
```

Verify:

```text
1. 选中 Cursor
2. 生成 Apply Plan
3. 确认执行
4. 本地出现 ~/.cursor-manager-preview.json
5. UI 展示成功结果和改动文件路径
```

- [ ] **Step 6: 提交第一个写入闭环**

```bash
git add packages/adapters packages/server packages/web
git commit -m "Prove the preview-to-apply workflow with a constrained Cursor write path

Constraint: V1 needs one end-to-end apply flow without risking real platform breakage
Rejected: Write directly into Cursor production config on first pass | too risky before broad verification
Confidence: medium
Scope-risk: moderate
Directive: Expand apply scope only after preview files and rollback paths are verified
Tested: pnpm dev with manual preview and apply verification
Not-tested: rollback UX and multi-platform conflict handling"
```

## Task 11: 收尾验证与文档补充

**Files:**
- Modify: `README.md`
- Modify: `docs/superpowers/specs/2026-04-22-ai-platform-manager-design.md`

- [ ] **Step 1: 写 `README.md` 最小使用说明**

```md
# AI Platform Manager

## Development

- `pnpm install`
- `pnpm dev`
- `pnpm test`
- `pnpm typecheck`
```

- [ ] **Step 2: 运行完整验证**

Run:

```bash
pnpm test
pnpm typecheck
pnpm build
```

Expected:

```text
PASS
Exit code 0
```

- [ ] **Step 3: 做一次本机人工验收**

Checklist:

```text
1. 能看到 Cursor / Claude Code / Codex 的安装状态
2. 平台详情页能正常切换
3. Config 中敏感信息已脱敏
4. Cursor 预览接入与执行接入完成
```

- [ ] **Step 4: 提交收尾文档和最终验证**

```bash
git add README.md docs/superpowers/specs/2026-04-22-ai-platform-manager-design.md
git commit -m "Document and verify the first usable AI platform manager release

Constraint: A local ops-style tool is only useful if setup and behavior are obvious
Rejected: Leave usage implicit in the codebase | slows future iteration and review
Confidence: high
Scope-risk: narrow
Directive: Keep README commands aligned with actual workspace scripts
Tested: pnpm test && pnpm typecheck && pnpm build
Not-tested: packaged desktop distribution"
```

## Self-Review

### Spec coverage

- 平台发现：由 Task 5 和 Task 6 覆盖
- `Skills / MCPs / Config` 查看：由 Task 8 和 Task 9 覆盖
- 配置脱敏：由 Task 3 和 Task 9 覆盖
- 至少一个平台的接入闭环：由 Task 10 覆盖
- 验收与文档：由 Task 11 覆盖

### Placeholder scan

- 所有关键步骤都给出了具体文件、命令和最小代码片段
- 未使用 `TODO`、`TBD` 或“类似 Task N”的占位写法

### Type consistency

- 平台统一围绕 `Platform`、`ExtensionItem`、`ConfigEntry`、`ApplyPlan`
- Adapter、Manager、Server、Web 都依赖同一套核心模型
