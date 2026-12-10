# Aeolus-Wra 后端架构与性能优化实施规范（供 GPT 执行）

> **给执行端（GPT / Codex）的接手说明**：
> 开始修改前，请先按 [HANDOFF.md](../handoffs/HANDOFF_HISTORY_THROUGH_20261210.md) 与 [docs/COLLABORATION.md](../../COLLABORATION.md) 核对当前 Git 分支与工作区状态，从当前核实基线切出独立工作分支（例如 `codex/backend-optimization-YYYYMMDD`），按本文档的任务顺序（TDD：先写测试 -> 验证失败/基准 -> 实现 -> 跑通全量检查 -> 分步提交）推进。

**目标（Goal）**：在不改变任何风资源工程计算结果、不破坏前端现有 API 契约、不丢失本机已存历史数据的前提下，解决后端 JSON 全量时序存储膨胀、长序列百万级重复时间解析、预览全盘重算哈希、`@lru_cache` 实例泄漏及千行单文件耦合问题，并补齐固定偏移时区与同塔多文件拼接能力。

**架构策略（Architecture）**：
1. **存储层双读解耦**：`LocalStore` 对新写入的 `datasets` 采用“轻量元数据 `.json` + 列式二进制 `.npz`（`int64` UTC 秒级时间轴 + `float64` 通道数组）”分离存储，同时对磁盘已有的旧版全内联 `datasets/*.json` 保持自动回退读取（零迁移兼容）。
2. **计算与时间轴向量化**：用 `int64` epoch 秒数组的二分查找（`np.searchsorted`）和向量化整点分桶替代全量 `datetime.fromisoformat` 循环；用 NumPy 数组运算替代扇区分箱与质控审核中的 Python 标量循环。
3. **门面兼容拆分**：将近千行的 `services/analysis.py` 按职责拆分为常规分析、相关性、长期参考与公共时序模块，保留 `services/analysis.py` 导出原有全部符号以兼容既有调用与测试。

**技术栈约束（Tech Stack）**：Python `>=3.12`、FastAPI、Pydantic v2、NumPy `>=2,<3`、SciPy `>=1.14,<2`、标准库 `zoneinfo` / `csv` / `hashlib`（**严禁新增重型第三方依赖**）。

**关联规范（Specs）**：
- [HANDOFF.md](../handoffs/HANDOFF_HISTORY_THROUGH_20261210.md)
- [docs/ARCHITECTURE.md](../../ARCHITECTURE.md)
- [docs/COLLABORATION.md](../../COLLABORATION.md)
- [docs/WIND_RESOURCE_METHODS.md](../../WIND_RESOURCE_METHODS.md)
- [docs/DATA_DICTIONARY.md](../../DATA_DICTIONARY.md)

---

## 全局红线约束（Global Constraints）

以下约束适用于本文档所有任务，任何一步均不得违反：

1. **工程算法与数学结果 100% 等价**：严禁更改任何国标/行标公式、常数（如干空气密度 `273`、`287`）、风速中心分箱边界（`[0, 0.5)`、`[j-0.5, j+0.5)`、`>=25.5`）、风向扇区边界与 `360°` 归北规则、静风阈值、完整小时聚合口径（小时内缺任一应测槽或含非有限值则整小时置 `NaN`，禁止将小时值复制填充为 10min）、湍流样本标准差 `ddof=1`、极值 I 型表列系数等。新旧实现同输入浮点误差须满足 `abs_tol <= 1e-12`。
2. **零新增第三方运行依赖**：仅允许使用 [backend/pyproject.toml](../../../backend/pyproject.toml) 中已声明的依赖及 Python 3.12 标准库。不得引入 `pandas`、`polars`、`pyarrow`、`sqlalchemy`、`redis` 等包，确保 [Start-Aeolus-Offline.cmd](../../../Start-Aeolus-Offline.cmd) 与现有 `.venv` 离线直接运行。
3. **Phase 1 前端零改动与 HTTP 契约兼容**：现有全部 `/api/v1/*` 路由路径、请求参数结构、响应 JSON 字段名与嵌套层级、错误码（业务适用条件失败返回 HTTP `422` 且 `{"detail": "..."}`，体积超限返回 `413`）必须保持 100% 兼容。
4. **历史数据免迁移向后兼容**：本机 `data/engine/` 下已存在的旧版 `originals/*.bin`、`files/*.json`、`datasets/*.json`（内联 `timestamps` 与 `values`）、`runs/*.json`、`concurrent/*.json` 必须无需任何手工脚本即可正常读取、分析、对比与导出报告。
5. **既有测试导入路径完全保留**：现有 `tests/*.py` 中的全部导入语句（如 `from wind_platform.services.analysis import LongTermOptions, run_long_term, aggregate`、`LocalStore.put` / `LocalStore.get` 的返回字典结构）必须原样可用，不得删改既有黄金测试断言来迁就新代码。
6. **不可覆盖与安全反序列化**：原始文件与派生快照继续保持 append-only（排他创建 `"x"` / `"xb"`，禁止覆盖已有文件）；读取 `.npz` 必须显式指定 `allow_pickle=False`。

---

## 高风险边界与审查焦点（Review Focus）

实现时须重点防范以下 6 类隐蔽故障，并在对应任务的测试中显式钉死：

1. **旧版内联 `datasets/*.json` 回退读取**：当磁盘上仅有旧格式 `datasets/{id}.json`（无配套 `{id}.npz`）时，`store.get("datasets", id_)`、`store.get_dataset_meta(id_)`、`store.get_dataset_arrays(id_)` 均须无缝回退解析旧 JSON，不得抛出 `FileNotFoundError`。
2. **流式头部预览的多字节编码截断与大表头行号**：`POST /files/{id}/preview` 按头部字节读取时，必须在完整换行符 `\n` 处截断（切勿截断在 UTF-8 中文字符或 Windographer `[°C]` 混合字节中间，否则 `decode_text` 会误判 UTF-8 失败并回退 GB18030 产生乱码）；当用户指定较大的 `header_line`（例如 `header_line=400`）时，须自动按需读取至至少 `header_line + 305` 行，同时返回的 `line_count` 必须使用上传时记录的真实总行数而非截断行数。
3. **`Asia/Shanghai` 1986–1991 历史夏令时（DST）精确性**：40 年长序列再分析数据（如 1985–2025 ERA5）若配置 `timezone="Asia/Shanghai"`，`1992-01-01T00:00:00Z`（epoch `694224000`）之前中国实行过夏令时（UTC+9）。整数算术整点分桶快路径（固定 `+28800` 秒）仅适用于 `"UTC"`、固定偏移时区（`Etc/GMT*`）以及最小时间戳 `>= 694224000` 的 `"Asia/Shanghai"`；一旦包含 `1992-01-01Z` 之前的时间戳且为具名 IANA 时区，必须回退 `ZoneInfo` 转换以保证与现行口径逐小时 100% 一致。
4. **带引号 CSV 单元格与空白尾列裁剪**：`split_line()` 对不含双引号 `"` 的非空行可使用 `line.split(sep)` 快路径，但包含 `"` 的行必须回退 `csv.reader([line], delimiter=sep)`；且必须保留 `normalize_record()` 仅允许裁剪表头已声明空白尾列的严格校验。
5. **`turbulence-hourly` 前端直读表兼容**：前端 `frontend/src/features/wind-workspace/model.ts` 与 `BaseResultView.tsx` 直接从 `run.outputs["turbulence-hourly"].rows` 渲染“逐小时十分钟最大湍流”表格。Phase 1 中 `POST /api/v1/analysis` 与 `GET /api/v1/runs/{id}` 返回的 `outputs["turbulence-hourly"]["rows"]` **不可省略**；若落盘时将大表拆为侧车文件，`store.get("runs", id_)` 必须自动透明拼回，同时提供 `store.get_run_meta(id_)` 供后端内部只需读取 `config`/`summary` 的逻辑（如多塔对比、长期月玫瑰、实测风向）跳过大表读取。
6. **确定性派生快照的并发幂等性**：`run_measured_direction` 改用确定性 ID 落盘时，若两个并发请求同时计算并调用排他写入，后到达者捕获 `FileExistsError` 后应直接读取并返回已落盘的 `runs/{id}.json`，不得向客户端抛错。

---

## 文件结构规划（File Map）

- **修改（Modify）**：
  - `backend/src/wind_platform/services/store.py`：路径锚定、原文件按行头部读取、`datasets` 的 `.npz + .json` 列式双读存储、`has()` 与 `get_run_meta()`。
  - `backend/src/wind_platform/api/wind.py`：上传记录 `line_count`、预览改用头部流式读取、`GET /datasets/{id}` 改用 `get_dataset_meta()`。
  - `backend/src/wind_platform/core/calculations.py`：`numbers()` 数组快路径、向量化 `sector_indices()`、`rose()` 与 `conditional_sector_offsets()` 向量化分箱。
  - `backend/src/wind_platform/core/ingestion.py`：`split_line()` 无引号快路径、`parse_dataset()` 时区实例循环外缓存及支持固定 UTC 偏移（Phase 2）。
  - `backend/src/wind_platform/services/measured_direction.py`：移除 `@lru_cache`，改用确定性快照 ID 持久化复用与列式读取。
  - `backend/src/wind_platform/services/concurrent.py`：接入 `timeseries.py` 与按需列读取。
  - `backend/src/wind_platform/services/comparison.py`：接入 `get_run_meta()` 与按需列读取。
  - `backend/src/wind_platform/services/processing.py`：接入按需列读取、收紧 `operation` 等字段为 `Literal`（Phase 2 增加同塔多数据集拼接）。
  - `backend/src/wind_platform/services/review.py`：复用单次小时聚合与 NumPy 向量化候选标记，保持标记顺序与文案完全一致。
  - `backend/src/wind_platform/services/analysis.py`：拆分为门面模块（保留全部原有符号重导出）。
- **新增（Create）**：
  - `backend/src/wind_platform/services/timeseries.py`：基于 `int64` UTC epoch 秒的时间切片、完整小时向量化聚合、本地日历字段提取。
  - `backend/src/wind_platform/services/wind_analysis.py`：常规风况分析（原 `analysis.py` 前半部分）。
  - `backend/src/wind_platform/services/correlation.py`：同期相关性分析（原 `analysis.py` 中段）。
  - `backend/src/wind_platform/services/long_term.py`：长期参考年际与累计玫瑰分析（原 `analysis.py` 后段）。
  - `tests/test_store_optimization.py`
  - `tests/test_vectorized_equivalence.py`
  - `tests/test_timeseries_acceleration.py`

---

## Phase 1：无感内核提速、存储解耦与结构治理（前端零改动，必做）

### Task 1：`LocalStore` 列式双读存储、路径锚定与头部流式预览

**Files:**
- Modify: `backend/src/wind_platform/services/store.py`
- Modify: `backend/src/wind_platform/core/ingestion.py`（`preview` 增加可选 `total_lines: int | None = None` 参数）
- Modify: `backend/src/wind_platform/api/wind.py`
- Test: `tests/test_store_optimization.py`

**Interfaces:**
- `LocalStore.__init__(self, root: Path | None = None)`：
  - `root` 显式传入时直接使用 `Path(root)`；
  - 否则若环境变量 `AEOLUS_DATA_DIR` 非空则使用 `Path(os.environ["AEOLUS_DATA_DIR"])`；
  - 否则定位仓库根目录下的 `data/engine`（若 `Path(__file__).resolve().parents[4]` 下存在 `backend` 目录则取该根下的 `data/engine`，否则回退 `Path("data/engine").resolve()`）。
- `LocalStore.has(self, collection: str, id_: str) -> bool`
- `LocalStore.read_original_lines_head(self, digest: str, min_lines: int = 350, max_bytes: int = 524288) -> bytes`：
  - 若原文件体积 `<= max_bytes`，调用 `read_original(digest)` 校验完整哈希并返回；
  - 若原文件体积 `> max_bytes`，流式分块读取直至换行符数量 `>= min_lines` 且字节数 `>= 65536`（上限保护 `8 * 1024 * 1024`），若未读到文件末尾则截断至最后一个 `\n`（含 `\n`），避免截断多字节字符。
- `LocalStore.put(self, collection: str, data: dict, id_: str | None = None) -> dict`：
  - 当 `collection == "datasets"` 且包含 `"timestamps"` 与 `"channels"` 时：
    1. 将 `timestamps` 转为 `epoch_seconds: np.ndarray`（`dtype=np.int64`）；将每个通道 `values` 转为 `np.ndarray`（`dtype=np.float64`，`None -> np.nan`），并在通道元数据上写入 `"valid_count": int(np.isfinite(arr).sum())`。
    2. 先以排他模式 `(folder / f"{id_}.npz").open("xb")` 调用 `np.savez` 写入 `epoch_seconds` 与各通道数组（键名为 `f"ch_{c['id']}"`）。
    3. 再以排他模式 `(folder / f"{id_}.json").open("x", encoding="utf-8")` 写入不含 `timestamps` 和通道 `values` 的元数据 JSON（带 `"storage_format": "npz-v1"`）。
    4. 函数返回值仍保持完整内存 `dict`（含 `id`、`timestamps` 及带 `values` 的 `channels`），兼容所有既有调用方。
- `LocalStore.get_dataset_meta(self, id_: str) -> dict`：仅读元数据 JSON 并返回与 `dataset_summary()` 一致的结构；兼容旧版内联 JSON。
- `LocalStore.get_dataset_arrays(self, id_: str, channel_ids: Collection[str] | None = None) -> tuple[dict, np.ndarray, dict[str, np.ndarray]]`：返回 `(meta, epoch_seconds, {cid: float64_ndarray})`；`np.load` 必须传 `allow_pickle=False` 且仅提取 `channel_ids` 指定列（`None` 表示全部通道）；旧版内联 JSON 无 `.npz` 时自动从 JSON 解析回退。
- `LocalStore.get(self, collection: str, id_: str) -> dict`：当 `collection == "datasets"` 且 `"storage_format" == "npz-v1"` 时，从 `.npz` 还原 `timestamps`（UTC `isoformat()`）与各通道 `values`（`list[float | None]`，非有限值还原为 `None`），保证既有测试与导出接口 100% 兼容。
- `LocalStore.get_run_meta(self, id_: str) -> dict`：读取 `runs/{id}.json`（供后续侧车扩展预留统一轻量入口）。

- [ ] **Step 1：在 `tests/test_store_optimization.py` 编写存储双读、多字节截断预览与路径锚定失败测试**
  - 测试 1：通过 `store.put("datasets", ...)` 写入后，磁盘上同时存在 `{id}.json` 与 `{id}.npz`，且 `{id}.json` 不含 `"timestamps"` 与 `"values"`；调用 `store.get("datasets", id_)` 还原的数据与原字典完全一致；调用 `store.get_dataset_arrays(id_, channel_ids={"c0"})` 仅返回 `{"c0": ndarray}`。
  - 测试 2：手工在 `tmp_path / "datasets"` 写入一份无 `.npz` 的旧版全内联 `{old_id}.json`，验证 `store.get("datasets", old_id)`、`store.get_dataset_meta(old_id)`、`store.get_dataset_arrays(old_id)` 均能正确读取。
  - 测试 3：构造 > 600KB、含中文表头与第 380 行才出现表头的大文本文件上传，调用 `POST /api/v1/files/{id}/preview`（`header_line=380`），验证不出现 UTF-8 截断乱码，且返回的 `line_count` 等于整文件真实总行数。
  - 测试 4：切换工作目录 `monkeypatch.chdir( ROOT / "backend" )` 且不传 `root`、不设 `AEOLUS_DATA_DIR`，验证 `LocalStore().root` 仍指向仓库根下的 `data/engine`。

- [ ] **Step 2：运行新增测试确认按预期失败**
  - Run: `.venv\Scripts\python.exe -m pytest tests/test_store_optimization.py -q`

- [ ] **Step 3：实现 `store.py`、`ingestion.py`（`preview` 的 `total_lines`）与 `api/wind.py` 适配**
  - 在 `api/wind.py` 的 `upload()` 中将 `"line_count": result["line_count"]` 存入 `files` 元数据；
  - 在 `file_preview()` 中调用 `local.read_original_lines_head(meta["sha256"], min_lines=config.header_line + 310)` 并向 `preview(..., total_lines=meta.get("line_count"))` 透传总行数；
  - 在 `get_dataset()` 中直接调用 `store(request).get_dataset_meta(id_)`。

- [ ] **Step 4：运行新增测试与全量现有测试确认全部通过**
  - Run: `.venv\Scripts\python.exe -m pytest -c backend/pyproject.toml -q`

- [ ] **Step 5：提交 Task 1**
  - Commit message: `perf(store): separate columnar npz dataset arrays and stream file preview head`

---

### Task 2：`core` 计算层与文本导入解析向量化提速

**Files:**
- Modify: `backend/src/wind_platform/core/calculations.py`
- Modify: `backend/src/wind_platform/core/ingestion.py`
- Test: `tests/test_vectorized_equivalence.py`

**Interfaces:**
- `calculations.numbers(values) -> np.ndarray`：
  - 若 `isinstance(values, np.ndarray)` 且 `np.issubdtype(values.dtype, np.number)`，直接返回 `values.astype(np.float64, copy=False)`；
  - 其他序列保持将 `None` 转为 `np.nan` 并返回 `float64` 数组。
- `calculations.sector_indices(degrees, sectors: int = 16) -> np.ndarray`：
  - 校验 `sectors >= 1`，输入有限且满足 `(0 <= d) & (d <= 360)`（否则抛 `CalculationError`）；
  - 使用 `width = 360 / sectors`，`np.floor(((np.mod(d, 360.0)) + width / 2) / width).astype(int) % sectors` 一次性计算全部扇区下标；
  - 保留原标量函数 `sector_index(degrees: float, sectors: int = 16) -> int` 签名与异常行为不变。
- 更新 `rose()` 与 `conditional_sector_offsets()` 内部改用 `sector_indices()` 与 `np.bincount` 统计频数与风能立方和。
- `ingestion.split_line(line: str, delimiter: str) -> list[str]`：
  - 对 `tab`/`comma`/`semicolon`，当 `line` 非空且 `'"' not in line` 时直接 `return line.split(sep)`；含 `"` 或空字符串时回退 `next(csv.reader([line], delimiter=sep))`。
- `ingestion.parse_timestamp(text: str, timezone: str, format_: str, zone: ZoneInfo | None = None) -> datetime`：
  - 允许调用方预先构造并传入 `zone = ZoneInfo(timezone)`，在 `parse_dataset()` 行循环外缓存 `ZoneInfo` 实例。

- [ ] **Step 1：在 `tests/test_vectorized_equivalence.py` 编写边界与等价性测试**
  - 覆盖扇区临界角 `[0, 360, 348.75, 11.249, 11.25, 22.5, 180, 359.9999]` 在 `sectors=16, 12, 36` 下 `sector_indices` 与 `[sector_index(x, s) for x in arr]` 逐项完全相等，且越界值（`-0.01`, `360.01`, `np.nan`）同样抛 `CalculationError`。
  - 使用固定随机种子生成 50,000 点含静风、零值、缺测 `None`、`360°` 边界的合成风速风向序列，验证优化后 `rose()`、`frequencies()`、`turbulence()`、`conditional_sector_offsets()` 输出与预期逐字段 `pytest.approx(..., abs=1e-12)` 一致。
  - 验证含双引号包裹逗号字段（如 `"WS, 80m",5.2`）与普通无引号行在 `split_line()` 下解析结果一致。

- [ ] **Step 2：运行测试并实现 `calculations.py` 与 `ingestion.py` 优化**
  - Run: `.venv\Scripts\python.exe -m pytest tests/test_vectorized_equivalence.py tests/test_wind_golden.py tests/test_windographer_import.py -q`

- [ ] **Step 3：提交 Task 2**
  - Commit message: `perf(core): vectorize sector binning and fast-path numeric arrays and csv splitting`

---

### Task 3：时间轴 `int64` 二分切片、完整小时向量化聚合与各分析服务加速

**Files:**
- Create: `backend/src/wind_platform/services/timeseries.py`
- Modify: `backend/src/wind_platform/services/analysis.py`
- Modify: `backend/src/wind_platform/services/concurrent.py`
- Modify: `backend/src/wind_platform/services/comparison.py`
- Modify: `backend/src/wind_platform/services/processing.py`
- Modify: `backend/src/wind_platform/services/review.py`
- Test: `tests/test_timeseries_acceleration.py`

**Interfaces（`services/timeseries.py`）：**
- `boundary_epoch(text: str, timezone: str) -> int`：将起点/终点文本解析为 UTC epoch 秒（整数），若含非零秒/微秒保留精确比较或校验。
- `slice_epoch_period(meta: dict, epoch_seconds: np.ndarray, start: str | None = None, end: str | None = None) -> tuple[datetime, datetime, slice | np.ndarray]`：
  - 左闭右开 `[a, b)`，`a >= b` 抛 `CalculationError`；
  - 若 `epoch_seconds` 单调递增（标准导入保证），使用 `np.searchsorted` 返回零拷贝 `slice(lo, hi)`，否则返回布尔掩码。
- `fixed_offset_seconds(timezone_name: str, min_epoch: int | None = None) -> int | None`：
  - `"UTC"` 返回 `0`；`"Etc/GMT-8"` 返回 `28800`（按 POSIX `Etc/GMT` 符号反向规则解析任意 `Etc/GMT±N`）；
  - `"Asia/Shanghai"` 当 `min_epoch is not None and min_epoch >= 694224000`（`1992-01-01T00:00:00Z`）时返回 `28800`，否则返回 `None`（走 `ZoneInfo` 安全路径）。
- `aggregate_complete_hours(epoch_seconds: np.ndarray, arrays: list[np.ndarray], interval_minutes: int, timezone_name: str, direction_indices: set[int] | None = None) -> tuple[np.ndarray, list[np.ndarray]]`：
  - 严格执行与原 `aggregate()` 完全相同的工程语义：`interval_minutes > 60` 或 `60 % interval_minutes != 0` 抛 `CalculationError`；仅当同一本地整点小时内具备全部 `60 // interval_minutes` 个不同分钟槽且该通道在该小时内全部有限时才输出均值（风向通道输出圆周均值 `circular_mean`，模长 `< 1e-10` 置 `np.nan`），否则输出 `np.nan`。
  - 当样本按时间严格递增且属于固定偏移快路径时，利用 NumPy 分组索引/重塑向量化计算，避免数万次 `datetime` 对象分配。
- `local_month_hour(epoch_seconds: np.ndarray, timezone_name: str) -> tuple[np.ndarray, np.ndarray, np.ndarray]`：返回本地 `(years, months, hours)` 整数数组（支持固定偏移公历向量化转换及 `ZoneInfo` 回退）。

- [ ] **Step 1：在 `tests/test_timeseries_acceleration.py` 编写等价性与长序列性能测试**
  - 测试 1（跨历史夏令时等价性）：构造覆盖 `1989-05-01`（中国夏令时期间）与 `2024-05-01` 的 10min 序列（含缺槽小时、含 `NaN` 小时、跨 `355°/5°` 北风小时、对向 `0°/180°` 抵消小时），对比 `aggregate_complete_hours` 与原 `aggregate` 输出完全一致。
  - 测试 2（30 年长期参考加速基准）：构造 30 年（`262,968` 小时）合成参考数据集并运行 `run_long_term`（窗口 `[30, 20, 10]` 含风向玫瑰），验证结果准确且单次 `run_long_term` 执行耗时 `< 0.5s`。
  - 测试 3（质控审核等价性）：构造触发范围越界、海平面气压、10min 风速突变、1h/3h 温压趋势、6h 连续不变、层间风速差全部 6 类规则的数据集，验证向量化改造后的 `review()` 返回的 `rows` 与 `summary` 同改造前逐项一致。

- [ ] **Step 2：实现 `services/timeseries.py` 并将 `analysis.py`、`concurrent.py`、`comparison.py`、`processing.py`、`review.py` 切换至 `get_dataset_arrays()` 与 `timeseries` 工具**
  - 同时修复 `analysis.py` 中 `statistic_output()` 对同一通道重复调用两次 `calc.wind_statistics()` 的冗余计算；
  - `comparison.py` 读取已存运行时改用 `store.get_run_meta()`。

- [ ] **Step 3：运行全量测试验证零回归**
  - Run: `.venv\Scripts\python.exe -m pytest -c backend/pyproject.toml -q`

- [ ] **Step 4：提交 Task 3**
  - Commit message: `perf(services): accelerate period slicing, hourly aggregation, long-term and qc review`

---

### Task 4：修复 `measured_direction` 的对象级 `@lru_cache` 为持久化确定性快照复用

**Files:**
- Modify: `backend/src/wind_platform/services/measured_direction.py`
- Test: `tests/test_store_optimization.py`（追加用例）

**Interfaces:**
- `run_measured_direction(store: LocalStore, analysis_id: str, sectors: int) -> dict`：
  - 移除 `@lru_cache(maxsize=32)`；
  - 先读取 `analysis = store.get_run_meta(analysis_id)` 校验 `analysis["kind"] == "analysis"`；
  - 计算确定性 32 位十六进制 ID：`derived_id = hashlib.sha256(f"measured-direction:{analysis['engine_version']}:{analysis_id}:{sectors}".encode()).hexdigest()[:32]`；
  - 若 `store.has("runs", derived_id)` 为真，直接返回 `store.get("runs", derived_id)`；
  - 否则使用 `store.get_dataset_arrays()` 与 `sector_indices()` 计算结果，调用 `store.put("runs", payload, id_=derived_id)` 保存（捕获 `FileExistsError` 时回退 `store.get("runs", derived_id)`）。

- [ ] **Step 1：编写测试验证重复调用返回同一运行 ID、跨新 `LocalStore` 实例（模拟进程重启）不产生重复落盘文件，且不同 `tmp_path` 的 `LocalStore` 绝不串缓存**
- [ ] **Step 2：修改 `measured_direction.py` 并运行 pytest 验证通过**
  - Run: `.venv\Scripts\python.exe -m pytest -c backend/pyproject.toml -q`
- [ ] **Step 3：提交 Task 4**
  - Commit message: `fix(measured-direction): replace store-bound lru_cache with deterministic run persistence`

---

### Task 5：拆分千行 `services/analysis.py` 并收紧入参 `Literal` 契约

**Files:**
- Create: `backend/src/wind_platform/services/wind_analysis.py`
- Create: `backend/src/wind_platform/services/correlation.py`
- Create: `backend/src/wind_platform/services/long_term.py`
- Modify: `backend/src/wind_platform/services/analysis.py`（精简为向后兼容重导出门面）
- Modify: `backend/src/wind_platform/services/processing.py`

**Interfaces & Schema Rules:**
- 按领域将原 `services/analysis.py` 拆分为上述三个独立模块（每个模块 `< 500` 行，职责单一），并在 `services/analysis.py` 中显式重导出：
  `AnalysisOptions`, `CorrelationOptions`, `LongTermOptions`, `run_analysis`, `run_correlation`, `run_long_term`, `correlation_data`, `reference_monthly_rose`, `aggregate`, `period`, `boundary`, `channel`, `speed_channels`, `selected_channel`, `times`, `values`, `channel_series`, `expected_count`, `group_statistics`, `shift_year`。
- 在不改变合法参数行为与 422 错误语义的前提下，为 Pydantic 模型补充清晰的 `Literal` 类型标注（使 OpenAPI `/docs` 自动暴露枚举约束）：
  - `AnalysisOptions.weibull_method`: `Literal["mle", "least-squares", "moments", "energy"] = "mle"`
  - `AnalysisOptions.qc_period`: `Literal["all", "analysis"] = "all"`
  - `AnalysisOptions.density_method`: `Literal["measured", "altitude", "manual"] = "measured"`
  - `AnalysisOptions.aggregation`: `Literal["hourly", "10min"] = "hourly"`
  - `CorrelationOptions.aggregation`: `Literal["hourly", "native"] = "hourly"`
  - `LongTermOptions.direction_period`: `Literal["baseline", "concurrent"] = "baseline"`
  - `ProcessingOptions.operation`: `Literal["representative-c1", "extrapolation", "gap-fill", "tower-shadow"]`
  - **注意**：检查现有测试是否对非法字符串断言了特定的中文 `CalculationError` 文案（通过 `pytest -q` 验证）；凡是有特定中文报错断言的字段，保留 `str` 类型 + 自定义 `@field_validator` 抛出对应的中文 `ValueError` / `CalculationError`，避免默认英文 Pydantic 错误破坏既有测试预期。

- [ ] **Step 1：执行拆分与类型收紧，运行 `scripts/check.py` 全套检查确认 0 警告、0 失败**
  - Run: `.venv\Scripts\python.exe scripts/check.py`
- [ ] **Step 2：提交 Task 5**
  - Commit message: `refactor(services): split analysis domain modules while preserving facade exports`

---

## Phase 2：工程闭环扩展（在 Phase 1 全绿通过后推进）

### Task 6：支持任意固定 UTC 偏移时区与同塔多时段数据集无损拼接

**背景**：目前上传超 32MB 文件提示“请按连续时段拆分”，且现场测风仪常按月/季度导出多份文件，但后端缺少将拆分解析后的多份同塔数据集拼接为单一完整周年/30 年数据集的接口；同时时区目前硬编码限制为 UTC 与 UTC+8。

**Files:**
- Modify: `backend/src/wind_platform/core/ingestion.py`
- Modify: `backend/src/wind_platform/services/timeseries.py`（统一时区解析与固定偏移提取）
- Modify: `backend/src/wind_platform/services/` 下调用 `ZoneInfo(...)` 的模块（统一改调 `resolve_timezone`）
- Modify: `backend/src/wind_platform/services/processing.py`（或新建 `backend/src/wind_platform/services/merging.py`）
- Modify: `backend/src/wind_platform/api/wind.py`
- Test: `tests/test_dataset_merge_and_timezones.py`

**Interfaces:**
1. **固定偏移时区支持（`resolve_timezone(name: str) -> tzinfo`）**：
   - 支持 `"UTC"`、`"Asia/Shanghai"`、所有合法 IANA `Etc/GMT±N`（如 `Etc/GMT-5`、`Etc/GMT+3`，注意 POSIX 规范中 `Etc/GMT-8` 表示东八区 `UTC+8`），以及显式固定偏移标识 `UTC+HH:MM` / `UTC-HH:MM`（如 `"UTC+05:30"`、`"UTC-03:00"`）；
   - **关键细节**：Python 标准库 `ZoneInfo("UTC+05:30")` 会抛 `ZoneInfoNotFoundError`，因此必须提供统一的 `resolve_timezone(name: str) -> tzinfo`（固定 `UTC±HH:MM` 返回 `datetime.timezone(timedelta(...))`，其余走 `ZoneInfo(name)`），并将 `services/` 中所有裸调 `ZoneInfo(...)` 的位置全部替换为 `resolve_timezone(...)`，同时在 `timeseries.fixed_offset_seconds()` 中同步识别 `UTC±HH:MM`；
   - `_detect_timezone()` 检测到非 0 / 非 +8 的固定偏移（如 `+05:30` 或 `-06:00`）时，直接返回规范化固定偏移字符串 `"UTC+05:30"` / `"UTC-06:00"`，不再报错拦截；对无法识别或含未消歧夏令时跳变的输入继续返回明确 422 中文提示。
2. **同塔多文件数据集拼接接口（`POST /api/v1/datasets/merge`）**：
   - 请求模型 `MergeDatasetsOptions(BaseModel)`：
     - `dataset_ids: list[str] = Field(min_length=2, max_length=120)`
     - `overlap_policy: Literal["error", "identical-only"] = "identical-only"`
   - 严格工程约束（任一不满足抛 `CalculationError` -> HTTP 422）：
     - 所有待合并数据集必须具有完全相同的 `stage`、`tower_id`、`options.interval_minutes` 与 `options.timezone`；
     - 通道列表按 `(quantity, statistic, height, unit, arm)` 必须完全一致（不允许静默丢弃通道或错位拼接）；
     - 合并后的时间轴严格递增且对齐步长网格；允许不同文件之间存在缺测时间缺口（与单文件含缺口规则一致，不伪造插补值）；
     - 若存在重叠时刻：`overlap_policy == "error"` 直接拒绝；`"identical-only"` 仅当所有通道在重叠时刻的值完全相同（或同为缺测 `NaN`）时去重合并，若同一时刻存在数值冲突则明确报出冲突时间戳并拒绝合并；
     - 生成全新不可变 `dataset`（写入 `.npz + .json`），记录 `"derived_from": dataset_ids` 与 `"transformation": {"operation": "merge", ...}`，返回 `dataset_summary`。

- [ ] **Step 1：在 `tests/test_dataset_merge_and_timezones.py` 编写多时区导入与多数据集拼接测试**
  - 测试 `UTC+05:30`、`UTC-04:00`、`Etc/GMT-7` 的头部自动识别、时间解析及小时聚合；
  - 测试将两份半年度 `qc` 数据集拼接为完整年度数据集后运行 `run_analysis`，结果与单文件全年导入完全一致；
  - 测试跨塔拼接、不同步长拼接、重叠时刻数值冲突均返回 422 与清晰中文原因。
- [ ] **Step 2：实现固定偏移时区与 `POST /api/v1/datasets/merge`，运行全套 `scripts/check.py`**
  - Run: `.venv\Scripts\python.exe scripts/check.py`
- [ ] **Step 3：提交 Task 6**
  - Commit message: `feat(backend): support fixed UTC offset timezones and multi-dataset lossless merge`

---

## 暂不纳入本轮的范围说明（Out of Scope for This Pass）

以下两项涉及前后端交互联动或外部模板核对，保持独立专项，**不在本轮修改中混入**：
1. **SQLite 接管前端 `localStorage` 项目与测风塔列表**：需前后端同步改造项目 CRUD 与首次打开自动迁移脚本，单独作为“工程持久化专项”推进。
2. **Word 报告原生 OpenXML 可编辑图表与 `.xla` / `.crtx` 1:1 模板还原**：按 [HANDOFF.md](../handoffs/HANDOFF_HISTORY_THROUGH_20261210.md) 待办第 2、3 项独立验收。

---

## 最终验收与交接留档清单（Definition of Done）

全部任务完成后，执行端（GPT）必须完成以下核验与留档：

1. **全量自动化门禁通过**：
   ```powershell
   .venv\Scripts\python.exe scripts/check.py
   ```
   确认 `ruff check`、`ruff format --check`、`pytest`（原有 78 项 + 本轮新增测试全部 passed）、前端 `lint`、`format:check`、`build` 全部退出码为 `0`。
2. **离线包同步构建（若前端有任何构建产物更新）**：
   确保 `frontend/dist` 与当前代码一致，离线入口 `scripts/offline.py` 可正常响应 `/api/v1/health` 与 `/api/v1/standards`。
3. **交接文档更新（遵循 [docs/COLLABORATION.md](../../COLLABORATION.md)）**：
   - 更新根目录 [HANDOFF.md](../handoffs/HANDOFF_HISTORY_THROUGH_20261210.md) 的最新分支、提交哈希、验证结果与完成摘要；
   - 在 `.local/handoffs/YYYY-MM-DD/GPT接续记录.md` 写入详细改动文件清单、测试命令输出、长序列性能对比实测数据及未改动边界说明。
