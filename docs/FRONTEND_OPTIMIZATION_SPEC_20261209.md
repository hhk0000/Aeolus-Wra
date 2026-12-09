# 前端优化与工程化文案清理任务书（2026-12-09）

> **执行方**：GPT  
> **验收方**：Antigravity  
> **目标目录**：`frontend/`（不改动后端 API 契约与 `backend/src/wind_platform/report_templates/`）

---

## 一、背景与约束

当前前端（React 19 + TypeScript + Vite）依赖非常轻量，但随着功能迭代已出现以下典型问题：

1. **存在非工程化的抒情/文艺/冗余引导文案与废弃展示组件**，不符合工程工具界面简洁、克制的要求。
2. **首屏单包过大**：`dist/assets/index-*.js` 已达 `544.65 kB`（触发 Vite `> 500 kB` 告警），所有工作区被一次性打入首屏。
3. **无 URL 状态同步**：切页仅靠内存 `useState`，刷新页面会强制跳回首页，浏览器前进/后退不可用。
4. **超大单文件难以维护**：`MesoscaleWorkspace.tsx`（2553 行）、`App.tsx`（1374 行）、`workspace.css`（4283 行）、`styles.css`（2970 行）耦合过重，局部状态变更容易引发整页重渲染或样式冲突。
5. **前端缺少自动化单元测试**，核心发电量/折减计算纯函数无回归保护。

### 硬性约束
- **不引入重型第三方 UI 组件库**（如 Ant Design / MUI / Tailwind 重写等），保持现有轻量技术栈与视觉基调。
- **不破坏任何已有后端接口调用**（`/api/v1/projects`、`/api/v1/reports/history`、`/api/v1/reports/assessment/*` 等）与 `?run=...` 快照预览链接。
- **保持 1280×800 与 1440×900 视口 0 px 横向溢出**，控制台与网络 0 报错。

---

## 二、具体执行任务

### 任务 1：删除全站与工程无关的抒情/修饰文案与废弃组件（必做）

**文案准则**：界面仅保留**工程术语、客观数据状态、明确操作指令**；全面删除文艺化命名、装饰性英文眉标、宣传口吻与口水化引导长句。

#### 1.1 已盘点的具体清理项
1. **`frontend/src/App.tsx`**
   - 主题配色名称由文艺化命名改为直白命名：
     - `浅杉绿` → `浅绿`
     - `海盐蓝` → `蓝色`
     - `松烟青` → `青绿`
     - `星墨灰` → `深灰`
   - 侧边栏精简装饰文案：
     - 移除或精简 `风资源分析工作空间`、`工作空间 ⌘`、`工作空间设置` 等非工程修饰文案（保留直接的 `Aeolus` 标识与 `个人设置` / 昵称即可）。
   - 新建项目弹窗：
     - 删除冗余介绍句 `创建项目并启用按项目归档与最新报告管理。` 与底部 `项目资料、最新归档报告与生成记录均由本机服务按项目持久化保存。`。
   - 删除项目确认弹窗：
     - 去掉 `保留留痕` 等口语/公文化表述，精简为直接事实说明：`删除后将移除项目归档目录与最新报告，原始测风文件与历史记录保留。`
2. **`frontend/src/features/wind-workspace/ProjectArchiveCenter.tsx`**
   - 删除各区块标题旁的冗长副标题（如 `仅展示当前推进中的活跃项目；完成后可归档至「历史项目」`、`记录平台生成过的全部项目报告（归档仅保留各项目最新 1 份文件）`）。
   - 精简空状态文案为简短工程状态：
     - `暂无进行中项目`
     - `暂无历史项目`
     - `暂无报告记录`
   - 顶部统计卡片副标题（`pac-stat-hint`）改为纯事实短标签或移除冗余说明（如 `按最近活跃排序`、`已归档`、`生成流水`）。
3. **`frontend/src/features/wind-workspace/StandardsLibrary.tsx` 及其他页面**
   - 删除装饰性英文眉标（如 `STANDARDS & METHODS` 等无实际信息增量的 `.ww-overline`）。
   - 逐文件检查 `frontend/src/**/*.tsx` 与 `frontend/index.html`，确保无其他抒情、宣传、欢迎语或非工程口水文案。
4. **删除未被引用的废弃文件与死样式**
   - 删除确认无外部引用的死文件：
     - `frontend/src/HeroFormulaCards.tsx`
     - `frontend/src/features/wind-workspace/ProjectDownloads.tsx`
   - 同步清理 `styles.css` / `workspace.css` 中仅服务于上述废弃文件或旧版首页卡片的无效 CSS 规则。

---

### 任务 2：首屏代码分割与按需懒加载（必做）

1. 在 `frontend/src/App.tsx` 中使用 `React.lazy` + `Suspense` 对重量级工作区进行按需加载：
   - `MesoscaleWorkspace`
   - `AnalysisWorkspace`
   - `ResultsWorkspace` & `ReportOutline`
   - `ReviewWorkspace`
   - `StandardsLibrary`
   - `SavedRunPreview`
2. 保持 `ReportExport.tsx` 对 `react-dom/server` 的动态 `import()`，确保 `server.browser-*.js` 不回流到首屏入口包。
3. 懒加载过渡态使用简洁轻量的加载占位（不闪烁、不跳动）。
4. **量化指标**：
   - `npm run build` **不再出现 Vite `Some chunks are larger than 500 kB` 警告**。
   - 入口主 chunk（`dist/assets/index-*.js`）体积压缩至 **≤ 250 kB**（未压缩）。

---

### 任务 3：轻量 URL 状态同步（必做）

> 不必引入 `react-router-dom`，使用原生 `URLSearchParams` + `window.history.pushState` / `popstate` 即可（天然兼容 `scripts/offline.py` 静态托管，无需后端新增通配路由）。

1. 将核心导航状态同步到 URL 查询参数（例如 `?page=config&project=<id>` 或 `?view=archived` / `?view=history`）：
   - 首页子视图：`active` / `archived` / `history`
   - 当前选中项目：`project=<project_id>`
   - 当前工作区页签：`page=0..5`（或语义化名称 `projects|config|charts|report|review|standards`）
2. 行为要求：
   - **刷新页面**后自动恢复到当前项目、当前工作区页签或当前项目中心子视图，不再强制跳回首页。
   - **浏览器前进 / 后退**可正常在页面与视图间切换。
   - 原有 `?run=<runId>&correlation=...&view=...` 的 `SavedRunPreview` 入口保持 100% 兼容。

---

### 任务 4：拆分超大单文件组件 & 隔离副作用（必做）

1. **拆分 `frontend/src/features/wind-workspace/MesoscaleWorkspace.tsx`（当前 2553 行）**
   - 按中尺度工作区的业务步骤拆分为独立子模块（建议放到 `frontend/src/features/wind-workspace/mesoscale/` 目录）：
     - 数据资料上传与文件槽位管理
     - 长期分析面板
     - 风资源分析面板
     - 发电量分析面板
     - 报告导出与图表预览面板
     - 共享类型/纯工具函数
   - 目标：`MesoscaleWorkspace.tsx` 入口编排文件降至 **≤ 600 行**，各子组件职责清晰。
2. **拆分 `frontend/src/App.tsx`（当前 1374 行）**
   - 将独立弹窗（个人资料弹窗、新建项目弹窗、删除确认弹窗）及顶栏/侧边栏拆分为独立组件，避免全局状态变更导致无关大子树重渲染。
   - 检查所有传给子组件 `useEffect` 依赖的回调，确保使用 `useCallback` 稳定引用，杜绝类似「历史记录闪烁」的副作用死循环。

---

### 任务 5：补充前端核心纯函数单元测试（必做）

1. 在 `frontend/package.json` 中引入 `vitest`（`devDependencies`）并新增 `"test": "vitest run"` 脚本。
2. 为核心工程计算纯函数补充单元测试（不依赖真实浏览器或后端）：
   - `frontend/src/features/wind-workspace/energySensitivity.ts`（总折减系数、敏感性上下限、自定义折减项计算）
   - `frontend/src/features/wind-workspace/energyResultModel.ts`（正选/备选/已删除分组统计、限电前后电量与等效小时数汇总）
   - URL 状态解析/序列化纯函数（任务 3 新增）
3. 所有新增测试需在 `npm --prefix frontend run test` 中稳定通过。

---

## 三、验收标准（交付后由 Antigravity 逐项验收）

GPT 完成后请确保以下全部通过，并简要列出修改文件清单与构建体积前后对比：

1. **文案与死代码验收**
   - 全站无文艺/抒情/宣传口吻文案（主题名、副标题、空状态、弹窗文案均符合工程工具风格）。
   - `HeroFormulaCards.tsx` 与 `ProjectDownloads.tsx` 已删除且无残留引用或无效 CSS。
2. **打包与性能验收**
   - `npm --prefix frontend run build` 0 报错且 **无 `> 500 kB` chunk 告警**，主入口 `index-*.js` ≤ 250 kB。
3. **代码结构验收**
   - `MesoscaleWorkspace.tsx` ≤ 600 行，`App.tsx` 显著瘦身，无循环依赖。
4. **自动化校验全绿**
   - `npm --prefix frontend run lint`（0 warning / 0 error）
   - `npm --prefix frontend run format:check`（全部符合 Prettier）
   - `npm --prefix frontend run test`（Vitest 全绿）
   - `npm --prefix frontend run build`（`tsc -b && vite build` 全绿）
   - 仓库根目录 `python scripts/check.py` 全绿
5. **实机交互验收（由验收方在隔离环境执行）**
   - 项目管理中心（进行中 / 历史项目批量选择与删除 / 历史记录筛选与删除）无闪烁、无报错。
   - 切换页签与项目后刷新页面仍停留在当前页，浏览器前进/后退正常。
   - 中尺度工作区 4 个步骤与发电量表交互正常，1280×800 与 1440×900 视口 0 px 横向溢出。
