# 风资源评估与主壳 GUI 视觉与交互收口交接（2026-11-27）

## 1. 背景与目标

基于 `gemini/assessment-gui-prompts-20261127`（commit `0fa71a1`，其上游为 Codex `codex/assessment-hourly-storm-density-20261127` commit `991ce50`，模板 `mesoscale/1.3.5`），综合 DSH 审美审查意见与用户确认的保留骨架，在独立分支 `gemini/gui-polish-v2-20261127` 完成纯前端主壳与风资源评估工作台 GUI 收口：

- **严格保留的产品骨架**：纵向工作流（`数据资料 → 风资源分析 → 长期参考`）、自动识别/默认回填、成果中心左目录右详情结构、红蓝基线图表绘制（`Plot`、`RoseChart` 等成熟组件完全未动）、报告可追溯链路（`mesoscale/1.3.5`、模板下载、原始文件只读与 Run 快照）。
- **本轮收口重点**：去除 AI 模板感与低对比度装饰、收敛每页重复的“报告类型”切换、隐藏评估模式下空白的“自动审查中心”、收起顶栏主题色点与项目卡显眼删除按钮、将原生文件按钮升级为拖拽区、为成果中心空态补齐直达分析的 CTA。

## 2. 本轮改动清单

1. **主壳与项目中心（`frontend/src/App.tsx`、`frontend/src/styles.css`）**
   - **去装饰与画布校准**：画布改为中性冷白 `#f5f7f9`，提升辅助文字对比度（`--ui-muted: #5e7068`）与禁用按钮可读性（`.ww-button:disabled`）；去除首页英文大写 eyebrow、抒情副标题及 AI 口吻侧栏说明，压缩首页 Hero 高度（`.hero.hero-compact`）。
   - **信息架构收敛**：
     - 评估模式（`reportType === "风资源评估"`）隐藏未实现的空白「自动审查中心」导航项。
     - 已保存项目不再在每页顶部重复展示「报告类型」单选卡片，改为顶栏只读标签 `.topbar-type-badge` 展示当前模式；切换报告类型收进项目卡 `···` 更多菜单（同时保留临时工作区 `!current` 的选择入口，以及可研/初设双历史项目切换器）。
     - 顶栏面包屑 `Aeolus Wra` 支持一键点击返回项目管理中心。
     - 主题色切换从顶栏常驻移至侧栏底部折叠面板 `<details className="sidebar-appearance">`（保留 4 套主题能力）。
     - 项目卡显眼红色「删除」按钮收进 `···` 更多菜单（`.project-more`）。

2. **风资源评估工作台（`frontend/src/features/wind-workspace/MesoscaleWorkspace.tsx`、`frontend/src/features/wind-workspace/workspace.css`）**
   - **纵向步骤导航状态点**：保留原有左侧三步纵向导航（`1. 数据资料`、`2. 风资源分析`、`3. 长期参考`），新增实心绿点（`.ww-step-dot-done`）与琥珀提醒点（`.ww-step-dot-warn`）即时反馈资料就绪、缺项或旧成果待重算状态。
   - **拖拽上传区（Tab 0）**：将主评估文件与可选 10 min 雷暴法文件上传升级为统一拖拽区（`.ww-dropzone`），支持直接拖入或点击选文件，已上传后以内联元数据标签展示高度、步长与时间范围，并提供替换/移除操作。
   - **阅读宽度与空态引导**：表单区域限制最大阅读宽度 `920px`（`.ww-assessment-form`）；图表成果中心（Page 2）在空态或加载失败时明确显示 `0 / N 组成果可用` 状态并提供主按钮「前往风资源分析」，消除死胡同。
   - **细节补强**：
     - 网页双轴图与频率图纵轴（`frontend/src/features/wind-workspace/chartTheme.ts`）默认顶部额外加 1 格刻度余量，与 Word 报告口径一致，避免峰值顶边。
     - 五日雷暴法控件补齐同级标题并与左侧输入框齐平，展开后 `C₁`/`C₂` 按两列均分铺满。
     - 外观主题收口为 4 套统一三字命名：**浅杉绿**（`fir`）、**海盐蓝**（`ocean`）、**松烟青**（`workbench`，按极简工作台规范）、**星墨灰**（`slate`，极简瑞士仪器风）。
     - 长期参考表（`3. 长期参考`）对选取的代表年整行加粗高亮，并新增第四列「风年与偏差条」（居中 `0%` 基准线，红/绿/蓝双向数据条，与可研模式一致）。
   - **零变动边界**：后端接口、计算逻辑、`mesoscale/1.3.5` Word 模板、以及 `Plot` / `RoseChart` / 极值结果卡片等成熟图表绘制结构均**未做破坏性改动**。

## 3. 验证结果

在仓库根目录执行全量检查 `.venv\Scripts\python.exe scripts/check.py`，全部通过：

- `ruff check` & `ruff format --check`：43 个 Python 文件全部通过。
- `pytest`：**150 passed**。
- `eslint .` & `prettier --check .`：0 errors，0 warnings。
- `tsc -b && vite build`：通过，耗时 1.46 s，`frontend/dist/` 已同步更新。

## 4. 分支与回退信息

- **当前分支**：`gemini/gui-polish-v2-20261127`
- **基线提交**：`0fa71a1`（`gemini/assessment-gui-prompts-20261127`，上游 `codex/assessment-hourly-storm-density-20261127 @ 991ce50`）
- **回退参考**：
  - 仅回退本轮 GUI 视觉与壳层改版：`git checkout 0fa71a1`
  - 回退至 Codex 后端/模板提交：`git checkout 991ce50`
- **未追踪文件**：仓库根目录 `AGENTS.md` 保持原样未纳入提交。
