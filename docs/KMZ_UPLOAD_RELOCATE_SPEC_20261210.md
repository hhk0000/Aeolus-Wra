# 发电量机位分组与编号呈现优化任务书（2026-12-10）

> **执行方**：GPT  
> **验收方**：Antigravity  
> **范围**：前端（KMZ 入口下沉方案 B + 编号显示）+ 后端（Excel 编号自动识别备选/正选 + Word 表 2.3-1 编号统一格式化为 `Fxx`）

---

## 一、任务 1：KMZ/KML 上传入口下沉（方案 B）与「1. 数据资料」布局整理

### 1.1 「1. 数据资料」改为 2 列等宽布局
- **`frontend/src/features/wind-workspace/mesoscale/AssessmentDataPanel.tsx`**
  - 移除第 3 张 `机位正备选（选填） / 拖拽或点击上传 KMZ / KML` 大卡片及 `uploadEnergyKMZ` prop。
  - 更新底部操作按钮显隐条件（不再依赖 `state.energyKMZ`）。
  - 统一两张卡片（「测风数据」与「发电量计算表」）底部的删除/移除按钮视觉风格（避免左卡实心红底「删除」、右卡白底「移除」的割裂感），同时保留「测风数据」走 `removeDialog` 二次确认、「发电量表」直接移除的交互逻辑。
- **`frontend/src/features/wind-workspace/workspace.css`**
  - `.ww-assessment-upload-grid` 改为 2 列等宽（`grid-template-columns: repeat(2, minmax(0, 1fr))`，窄屏仍单列）。

### 1.2 「4. 发电量分析」接入轻量 KMZ 导入/清除按钮
- **`frontend/src/features/wind-workspace/mesoscale/AssessmentEnergyPanel.tsx`**
  - 透传 `busy`、`uploadEnergyKMZ`，并提供 `onRemoveKMZ` 回调（沿用原移除 KMZ 的状态与项目归档 `kmz` 槽位清理逻辑）。
- **`frontend/src/features/wind-workspace/EnergyResultTable.tsx`** & **`energyResultTable.css`**
  - 在发电量结果表工具区（`.ww-energy-source-bar` 或 `.ww-energy-controls` 右侧，靠近「复制表格」）新增轻量次按钮：
    - 未导入 KMZ：显示 `导入 KMZ 分组`（上传中显示 `导入中…`），点击触发隐藏 `<input type="file" accept=".kmz,.kml" />`。
    - 已导入 KMZ：显示紧凑的 `KMZ · <文件名>` 标签（点击可替换）+ 旁侧 `移除` 按钮。
  - 更新未上传发电量表时的空状态提示，去掉「在 1. 数据资料中可选同步上传 KMZ/KML」的旧文案。
  - 保留后端 `/api/v1/reports/mesoscale/energy/kmz`、`energy_kmz.py` 及前端未匹配异常提示卡片（`ww-energy-exceptions`）正常工作。

---

## 二、任务 2：自动识别机位编号中的正/备选标签

- **支持写法**：`t22-备选`、`t22备选`、`t22（备选）`、`t22(备选)`、`T22_备用`、`22候选`、`t22-正选`、`t22（正选）` 等（不区分大小写，兼容全角/半角括号及 `-` / `_` / 空格分隔）。
- **KMZ/KML 侧**（`backend/src/wind_platform/services/energy_kmz.py`）：
  - 现有 `KEYWORDS` 与 `match_key` 已支持上述 3 种写法，请补充单元测试覆盖 `t22-备选`、`t22备选`、`t22（备选）` 三种用例确保不回归。
- **Excel 发电量表侧**（`backend/src/wind_platform/services/energy_results.py` & 前端 `energyResultModel.ts`）：
  - 解析发电量计算表（WT / 格林威治 / 兼容表）时，若某台机位的原始编号包含备选/正选关键词（复用 `energy_kmz.KEYWORDS` 规则），在解析结果中记录该机位的默认分组（如 `default_status: "backup" | "primary"`，或写入 `detected_groups`）。
  - 前端 `groupStatus()` 在用户未手动修改、且未导入 KMZ 覆盖时，优先采用 Excel 自动识别出的 `backup` / `primary` 分组；若后续导入了 KMZ 或用户手动点击了 `正 / 备 / 删`，则按 KMZ / 用户手动选择生效。
  - 后端 Word 导出默认分组逻辑与前端保持一致。

---

## 三、任务 3：最终结果纯数字机位编号统一格式化为 `Fxx`

### 3.1 格式化规则（前后端保持完全一致）
设计纯函数 `format_turbine_display_id(raw_id)`（后端）/ `formatTurbineDisplayId(rawId)`（前端）：
1. 先做 NFKC 归一化（全角转半角），剥离正/备选标签关键词（`备选`、`备用`、`候选`、`正选`、`拟选`、`主选`、`推荐`）及首尾残留的分隔符/括号 `-_()[]` 与空白。
2. 去掉纯数字尾部 `.0`（如 `16.0` → `16`），并清理纯数字首尾的 `#` 或 `号`（如 `#16`、`16#`、`16号` → `16`）。
3. **仅当清理后的主体为纯数字时**（如 `16`、`22`、`05`、`1`），在前面加 `F`：
   - `16` / `16.0` / `16#` → `F16`
   - `22-备选` / `22备选` / `22（备选）` → `F22`
   - `05` → `F05`，`1` → `F1`（保留原始数字位数，不强行补零）
4. **若本身已带字母或其他前缀**（如 `A12`、`F12`、`f12`、`T22`、`T22-备选`、`WTG16`、`1-1`、`北区1`）：
   - **一律不加 `F`**，保留其原有前缀（仅剥离正/备选标签，如 `A12` → `A12`、`F12` → `F12`、`T22-备选` → `T22`、`T22（备选）` → `T22`）。
   - 小写 `f` 开头接纯数字（如 `f12`）可规范为大写 `F12`。

### 3.2 生效范围与兼容性要求
- **内部键保持兼容**：机位内部 `id`（用于 `settings.groups`、`primary_ids`、KMZ 匹配）保持稳定兼容，不破坏已保存的历史项目配置。
- **前端展示全覆盖**：
  - `frontend/src/features/wind-workspace/EnergyResultTable.tsx`：主表「编号」列、`已删除机位` 列表、`未匹配机位` 列表、以及「复制表格（TSV）」输出的编号列，均统一显示 `formatTurbineDisplayId(row.id)`（例如 `F16`、`F22`）。
- **后端 Word 报告导出全覆盖**：
  - `backend/src/wind_platform/services/energy_word.py`（`turbine_lines()` 表 2.3-1）：写入 Word 表格的风机编号统一使用 `format_turbine_display_id(r["id"])`（如 `F16`、`F22`）。

---

## 四、验收标准
1. 「1. 数据资料」仅显示 2 张等宽卡片，两张卡片底部按钮样式统一；「4. 发电量分析」支持通过轻量按钮导入/替换/移除 KMZ。
2. 上传含 `16`、`A12`、`F12`、`22-备选`、`t22-备选`、`t22备选`、`t22（备选）` 的 Excel 或 KMZ 时：
   - 所有带「备选」写法均自动归入备选分组；
   - 网页发电量结果表、复制出的 Excel 文本、以及导出的 Word 表 2.3-1 中，纯数字编号呈现为 `F16`、`F22`，已带字母前缀的保持原有前缀（`A12` → `A12`、`F12` → `F12`、`t22-备选` → `t22` 或 `T22`，不叠加 `F`）。
3. 补充单元测验覆盖上述编号格式化与三种备选识别用例（前后端测试均需覆盖）。
4. 自动化校验全绿：
   - `python -m ruff check --config backend/pyproject.toml backend tests scripts`
   - `python -m pytest -c backend/pyproject.toml tests/test_energy_results.py tests/test_project_archive.py -q`（或对应发电量单测文件）
   - `npm --prefix frontend run lint`、`format:check`、`test`、`build`
