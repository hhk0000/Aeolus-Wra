# 「历史记录」列表修改意见（2026-12-10）

> **执行方**：GPT
>
> **验收方**：Antigravity
>
> **涉及范围**：项目管理中心「历史记录」表格（前端对齐与展示 + 后端 `report_summary` 补全等效小时数字段）

---

## 一、修改项清单

### 1. 「历史记录」表格「类型」列对齐与列宽均衡
- **问题现象**：当前「历史记录」表格中，`类型` 列与相邻列间距失衡，且表头与内容（`风资源评估` 胶囊标签）的视觉对齐不够工整。
- **修改要求**：
  - 检查 `frontend/src/features/wind-workspace/projectArchiveCenter.css` 与 `ProjectArchiveCenter.tsx` 中 `.pac-table.is-history` 的列宽与对齐样式：
    - 确保 `th.pac-col-type` 与 `td.pac-col-type` 使用一致的 `text-align` 与左右 `padding`，表头「类型」与下方「风资源评估 / 可研 / 初设」标签垂直对齐（推荐统一 `text-align: left`，或表头与单元格严格居中对齐，二选一保持视觉一条直线）。
    - 适当收紧 `.pac-table.is-history .pac-col-name` 宽度（当前 `22%` 偏宽，导致项目名与「类型」之间留白过大），使 `生成时间`、`项目名称`、`类型`、`地区`、`报告与摘要`、`操作` 六列分布紧凑均衡，且在 `1280×800` 与 `1440×900` 视口下保持 0 px 横向溢出。

---

### 2. 「报告与摘要」中电量标签改为显示等效小时数
- **问题现象**：当前摘要标签展示的是上网电量（如 `175984.30 MWh/y`、`159564.56 MWh/y`），工程查看时更关注**等效满负荷小时数（h）**。
- **后端修改**：
  - `backend/src/wind_platform/services/mesoscale_report.py`（约 L1507–L1531 `report_summary` 构造处）：
    - 在 `report_summary` 中新增 `equivalent_hours` 字段（默认 `None`）。
    - 生成发电量明细时，写入对应的等效满负荷小时数（与发电量表「平均值」行口径一致，即限电后/上网等效小时数；如 `energy_output` 中已有均值小时数字段则直接复用，否则在 `capacity > 0` 时计算 `final / capacity`）。
    - 保留原有 `net_energy_mwh`、`capacity_mw` 字段以兼容既有接口与历史数据。
  - `tests/test_project_archive.py`：补充断言验证 `summary["equivalent_hours"]` 正确写入并返回。
- **前端修改**：
  - `frontend/src/features/wind-workspace/projectArchiveApi.ts`：在 `ArchivedReportSummary` 类型中新增 `equivalent_hours?: number | null`。
  - `frontend/src/features/wind-workspace/ProjectArchiveCenter.tsx`（`formatSummaryTags` 函数，约 L32–L52）：
    - 将原来展示 `${net_energy_mwh} MWh/y` 的标签改为展示**等效小时数**，格式如 `1759.84 h`（保留 2 位小数）。
    - **兼容历史旧记录**：优先读取 `summary.equivalent_hours`；若旧记录中尚未写入该字段，但存在 `summary.net_energy_mwh != null` 且 `summary.capacity_mw != null && summary.capacity_mw > 0`，则前端自动按 `summary.net_energy_mwh / summary.capacity_mw` 兜底计算并显示（例如 `175984.30 / 100 = 1759.84 h`、`159564.56 / 83.75 = 1905.25 h`）。

---

## 二、验收标准
1. 「历史记录」表格中，所有记录（含历史旧记录与新生成报告）的摘要标签均显示等效小时数（`xxxx.xx h`），不再显示 `MWh/y`。
2. 「类型」列表头与内容严格对齐，各列间距自然紧凑，`1280×800` 与 `1440×900` 视口 0 px 横向溢出。
3. 自动化校验全绿：
   - `python -m ruff check --config backend/pyproject.toml backend tests scripts`
   - `python -m pytest -c backend/pyproject.toml tests/test_project_archive.py -q`
   - `npm --prefix frontend run lint`、`format:check`、`test`、`build`
