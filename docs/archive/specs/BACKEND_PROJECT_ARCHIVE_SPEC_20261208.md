# 后端重构实施文档：按项目归档、最新报告覆盖、全局历史记录与管理员删除密码

日期：2026-12-08（修订版 v2）  
适用分支：`codex/assessment-review-annual-20261129`（主仓库 `D:\HHK_WORK\3-AI 开发\风资源自动化分析平台`）  
实施范围：**纯后端存储、API 接口、管理员密码 CLI 工具与单元测试**（前端待后端验收通过后再单独重构，请勿改动现有前端页面与 Word 模板 `.docx`）。

---

## 1. 背景与核心概念区分

当前后端（`backend/src/wind_platform/services/store.py`、`backend/src/wind_platform/api/reports.py`）没有按项目归档结构，且报告只追加不覆盖。本次重构需严格区分以下两个概念与权限边界：

1. **「历史项目」与「历史记录」彻底分开**：
   - **进行中的项目**（`status = "active"`）：当前活跃、尚未归档的项目，按 `last_active_at`（最近活跃时间）倒序展示。
   - **历史项目**（`status = "archived"`）：已做完并手动归档的项目列表，支持查看、进入复算、下载最新 1 份报告、恢复为进行中、或由管理员输入密码删除。
   - **历史记录（全局报告生成日志）**：跨项目的全局报告生成流水，用于查看“平台上生成过哪些项目的报告”（无论项目当前处于进行中、已归档或后续被删除），每次生成报告写入一条轻量审计记录（不保存旧 `.docx` 实体文件）。
2. **归档报告以最新为准，自动覆盖**：
   - 每个项目在磁盘上**仅保留最新 1 份归档报告实体**：`data/engine/projects/{project_id}/latest_report.docx`。
   - 每次生成新报告时使用临时文件 + `os.replace()` 原子覆盖旧文件，同时向全局 `report_history.jsonl` 追加一条生成记录。
3. **管理员独占删除密码（面向后续上线平台）**：
   - 删除密码仅由管理员掌握，**严禁提供无需鉴权的网页设置/修改密码 HTTP 接口**，也**严禁在源码中硬编码明文密码**。
   - 密码仅通过服务端配置：优先读取服务端 `data/engine/admin_security.json`（`scrypt` 加盐哈希，由管理员通过服务端 CLI 工具 `scripts/set_admin_password.py` 设置），其次支持服务端环境变量 `AEOLUS_ADMIN_DELETE_PASSWORD`（便于线上部署注入）。
   - 若服务端未配置任何删除密码，删除接口直接拒绝并返回 HTTP `503`（`管理员尚未配置删除密码，暂不允许删除项目。`）。

---

## 2. 磁盘目录与数据模型设计

### 2.1 目录结构（位于 `AEOLUS_DATA_DIR`，默认 `data/engine`）

```text
data/engine/
├── originals/                     # 保持不变：SHA-256 原始文件只读去重库
├── assessment-files/              # 保持兼容：单文件元数据
├── assessment-runs/               # 保持兼容：分析快照
├── assessment-reports/            # 保持兼容：未传 project_id 时的旧导出路径
├── admin_security.json            # 新增：管理员删除密码 scrypt 哈希与随机盐（服务端管理）
├── report_history.jsonl           # 新增：全局报告生成流水（按行追加 JSON，每生成一次记一条）
└── projects/                      # 新增：按项目归档根目录
    └── {project_id}/
        ├── project.json           # 项目元信息、状态、当前生效资料槽位、最新报告元信息
        └── latest_report.docx     # 该项目最新 1 份归档报告（每次导出原子覆盖）
```

> 安全约束：`project_id` 必须严格校验格式 `^[A-Za-z0-9_-]{1,64}$`，且确认解析后路径位于 `(self.root / "projects").resolve()` 下，严防路径穿越。

### 2.2 `project.json` 结构

```json
{
  "id": "proj-1",
  "name": "鄂尔多斯市新能源开发利用有限公司达拉特旗风电项目",
  "type": "风资源评估",
  "assessment_source": "mesoscale",
  "region": "内蒙古",
  "status": "active",
  "created_at": "2026-12-08T10:00:00+08:00",
  "updated_at": "2026-12-08T16:00:00+08:00",
  "last_active_at": "2026-12-08T16:00:00+08:00",
  "archived_at": null,
  "files": {
    "source": { "id": "<file_id>", "name": "era5.txt", "kind": "source", "updated_at": "..." },
    "energy": { "id": "<file_id>", "name": "fulong.xlsx", "kind": "energy", "updated_at": "..." },
    "kmz": { "id": "<file_id>", "name": "points.kmz", "kind": "energy-kmz", "updated_at": "..." },
    "pressure": null,
    "thunderstorm": null
  },
  "engineering_files": [],
  "latest_report": {
    "id": "<uuid_hex>",
    "filename": "鄂尔多斯市新能源开发利用有限公司达拉特旗风电项目风资源评估报告2026年12月.docx",
    "template": "mesoscale/1.3.7",
    "generated_at": "2026-12-08T16:00:00+08:00",
    "size_bytes": 482310,
    "sha256": "<64_hex>",
    "summary": {
      "analysis_year": 2024,
      "consider_curtailment": true,
      "curtailment_percent": 7.0,
      "primary_count": 16,
      "capacity_mw": 80.0,
      "net_energy_mwh": 179099.16
    }
  }
}
```

### 2.3 全局 `report_history.jsonl` 单行记录结构

每生成一次报告（无论是否传 `project_id`，只要成功导出 Word 报告），追加 1 行 JSON：

```json
{
  "id": "<uuid_hex>",
  "generated_at": "2026-12-08T16:00:00+08:00",
  "project_id": "proj-1",
  "project_name": "鄂尔多斯市新能源开发利用有限公司达拉特旗风电项目",
  "project_type": "风资源评估",
  "region": "内蒙古",
  "filename": "鄂尔多斯市新能源开发利用有限公司达拉特旗风电项目风资源评估报告2026年12月.docx",
  "template": "mesoscale/1.3.7",
  "size_bytes": 482310,
  "sha256": "<64_hex>",
  "summary": {
    "analysis_year": 2024,
    "consider_curtailment": true,
    "curtailment_percent": 7.0,
    "primary_count": 16,
    "capacity_mw": 80.0,
    "net_energy_mwh": 179099.16
  }
}
```

- 读取全局历史记录接口返回时，动态补充两个只读派生字段（不改历史日志本身）：
  - `project_exists`: `bool`（对应 `project_id` 目录是否仍存在）
  - `latest_report_available`: `bool`（对应项目的 `latest_report.docx` 当前是否可下载）
- 项目被删除后，历史生成记录继续保留作平台审计留痕（`project_exists=false`, `latest_report_available=false`）。

---

## 3. REST API 接口规范

新增独立模块：
- 服务层：`backend/src/wind_platform/services/project_archive.py`
- 路由层：`backend/src/wind_platform/api/projects.py`（在 `backend/src/wind_platform/main.py` 注册）
- 管理员 CLI：`scripts/set_admin_password.py`（支持交互输入或参数在服务端写入 `data/engine/admin_security.json` 的 scrypt 哈希）

所有接口挂在 `/api/v1` 前缀下：

### 3.1 项目管理与归档（区分「进行中」与「历史项目」）

| 方法与路径 | 说明 | 请求 / 响应要点 |
| --- | --- | --- |
| `GET /api/v1/projects` | 查询项目列表 | Query：`status=active\|archived\|all`（默认 `all`）、`type`（可选）、`q`（按名称或地区模糊搜索）。按 `last_active_at` 倒序返回，每条含前端历史项目列表所需全部字段：`id, name, type, assessment_source, region, status, created_at, updated_at, last_active_at, archived_at, file_count, latest_report`。 |
| `POST /api/v1/projects` | 新建项目 | Body：`{ id?, name, type, assessment_source?, region? }`。默认 `status="active"`，创建 `projects/{id}/project.json`，返回完整项目对象。 |
| `GET /api/v1/projects/{project_id}` | 获取单项目归档详情 | 返回完整 `project.json`（含当前生效资料槽位与 `latest_report`）。 |
| `PATCH /api/v1/projects/{project_id}` | 更新元信息 / 手动归档 / 恢复 / 触达活跃 | Body（可选字段）：`{ name?, type?, assessment_source?, region?, status?: "active" \| "archived", touch_active?: bool, files?, engineering_files? }`。切换 `archived` 自动记录 `archived_at`；切换 `active` 清空 `archived_at` 并刷新 `last_active_at`；传 `touch_active: true` 刷新 `last_active_at`。 |
| `DELETE /api/v1/projects/{project_id}` | 管理员密码校验后删除项目 | Body：`{ password: str }`。先做服务端删除密码校验 + 防爆破限频（同一来源 1 分钟内连续输错 5 次返回 `429`）；密码未配置返回 `503`；密码错误返回 `403`（`删除密码错误，请重新输入。`）；校验通过后删除 `data/engine/projects/{project_id}/` 目录（含 `project.json` 与 `latest_report.docx`），保留 `originals/` 原始只读库与全局 `report_history.jsonl` 审计日志，返回 `{ deleted: true, id: project_id }`。 |
| `POST /api/v1/projects/sync-legacy` | 旧浏览器 `localStorage` 项目平滑迁移 | Body：`{ projects: [...] }`。对不存在的 `project_id` 幂等创建归档记录（若传入旧 `latest_report_id` 且对应 `assessment-reports/{id}.docx` 存在，将其复制为 `projects/{id}/latest_report.docx`）；已存在的 `project_id` 跳过不覆盖。 |

### 3.2 最新归档报告下载（每项目仅保留最新 1 份）

| 方法与路径 | 说明 | 请求 / 响应要点 |
| --- | --- | --- |
| `GET /api/v1/projects/{project_id}/report/latest` | 下载项目最新 1 份归档报告 | 读取 `projects/{project_id}/latest_report.docx`，返回 `Content-Disposition: attachment; filename*=UTF-8''{quoted_filename}`；无报告返回 `404`。 |

### 3.3 全局历史记录（与「历史项目」分开）

| 方法与路径 | 说明 | 请求 / 响应要点 |
| --- | --- | --- |
| `GET /api/v1/reports/history` | 查询全局报告生成历史记录 | Query：`q`（按项目名称、地区或报告文件名模糊搜索）、`project_id`（可选，过滤单项目）、`type`（可选，过滤项目类型）、`limit`（默认 `50`，最大 `200`）、`offset`（默认 `0`）。返回 `{ total, items }`，`items` 按 `generated_at` 倒序，每条附 `project_exists` 与 `latest_report_available`。 |

### 3.4 管理员删除密码状态查询（只读，不提供修改接口）

| 方法与路径 | 说明 | 请求 / 响应要点 |
| --- | --- | --- |
| `GET /api/v1/settings/delete-password` | 只读查询服务端是否已配置删除密码 | 返回 `{ configured: bool }`，绝不暴露密码、哈希或盐，**不提供任何 `PUT/POST` 网页改密接口**。 |

### 3.5 现有导出与上传接口对接（`backend/src/wind_platform/api/reports.py`）

1. **`POST /api/v1/reports/templates/{key}/{version}/export`**：
   - `request.form(max_files=2, max_fields=20)`，新增可选表单项 `project_id`（可选 `region`）。
   - **未传 `project_id` 时**：保持原有 `assessment-reports/{uuid}.docx` 逻辑零破坏，同时仍向全局 `report_history.jsonl` 追加一条生成记录（`project_id: null`、`project_name: project`）。
   - **传入 `project_id` 时**：
     - 原子覆盖写入 `projects/{project_id}/latest_report.docx`；
     - 更新 `project.json` 的 `latest_report`、`last_active_at`、`updated_at`；
     - 向全局 `report_history.jsonl` 追加一条生成记录（带项目名称、类型、地区、文件名、核心参数摘要）；
     - 响应头返回 `X-Assessment-Report-Id` 与 `X-Project-Id`。
2. **资料上传接口联动（向后兼容）**：
   - `POST /api/v1/reports/assessment/files/{kind}`、`POST /api/v1/reports/mesoscale/energy/parse`、`POST /api/v1/reports/mesoscale/energy/kmz` 支持可选表单项 `project_id`；若传入，自动更新对应 `project.json` 中对应资料槽位并刷新 `last_active_at`；未传时完全保持原行为。

---

## 4. 管理员删除密码安全规范

- **服务端设置方式**（二选一，文件优先或环境变量兜底）：
  1. 管理员运行 `python scripts/set_admin_password.py`（支持 `getpass` 交互输入，或 `--password` 供脚本调用）生成 16 字节随机盐 + `hashlib.scrypt(n=2**14, r=8, p=1)` 哈希，原子写入 `data/engine/admin_security.json`。
  2. 部署上线时亦可通过服务端环境变量 `AEOLUS_ADMIN_DELETE_PASSWORD` 提供（比较时同样使用 `hmac.compare_digest`）。
- **防爆破保护**：内存中按客户端 IP 统计失败次数，60 秒内连续错误 5 次返回 HTTP `429`（`密码错误次数过多，请 1 分钟后再试。`），校验成功后清零计数。
- **零泄露**：任何 API 响应、日志、报错信息均不得包含密码明文或哈希。

---

## 5. 单元测试与验收标准

新增测试文件 `tests/test_project_archive.py`，完成后运行 `python scripts/check.py` 必须全部通过（退出码 `0`）：

1. **项目归档与活跃排序**：新建项目默认 `active`；按 `status=active / archived / all`、类型、关键词筛选正确；严格按 `last_active_at` 倒序；手动归档写 `archived_at`，恢复为 `active` 清空 `archived_at` 并刷新 `last_active_at`。
2. **报告原子覆盖与全局历史记录分离**：
   - 同一项目连续导出 3 次 Word，磁盘 `projects/{id}/` 始终只有 1 个 `latest_report.docx` 且内容为第 3 次结果；
   - `GET /api/v1/projects/{id}/report/latest` 下载到的为第 3 次报告且文件名正确；
   - `GET /api/v1/reports/history` 返回全部 3 条全局生成记录（按时间倒序，含项目名、地区、文件名、核心摘要），且跨项目导出都能在全局历史记录中查到。
3. **资料按项目归档**：上传测风 TXT、发电量表、KMZ 传入 `project_id` 后，`project.json` 正确记录当前生效槽位并可正常下载；替换同类文件后槽位更新为最新文件。
4. **管理员删除密码与防爆破**：
   - 未配置密码时尝试删除返回 `503`；
   - 通过 `set_admin_password` 或 `AEOLUS_ADMIN_DELETE_PASSWORD` 配置后：输错密码返回 `403` 且项目完好；连续输错 5 次触发 `429`；输对密码返回 `200`，删除 `projects/{id}/` 目录但保留 `originals/` 及全局 `report_history.jsonl` 审计日志（查询历史记录时该条 `project_exists=false`）；
   - 确认不存在任何公开的 `PUT/POST /api/v1/settings/delete-password` 改密接口。
5. **旧数据平滑迁移与路径安全**：`POST /api/v1/projects/sync-legacy` 幂等不覆盖；非法 `project_id`（`../x`、`a/b`）全部拦截返回错误。
6. **全量回归**：`python scripts/check.py`（Ruff、`pytest`、ESLint、Prettier、`tsc -b && vite build`）全绿，且 `backend/src/wind_platform/report_templates/` 零改动。
