# 后端实施文档：移除删除项目密码校验接口与权限逻辑

日期：2026-12-08  
适用分支：`codex/assessment-review-annual-20261129`（主仓库 `D:\HHK_WORK\3-AI 开发\风资源自动化分析平台`）  
实施范围：**纯后端路由、服务、脚本与单元测试清理**（前端删除确认弹窗待后端改完后单独简化，请勿改动前端文件与 Word 模板）。

---

## 1. 变更目标
当前阶段暂不需要管理员删除密码权限校验，需将所有后端删除密码相关接口、校验逻辑与设置脚本完整移除，使 `DELETE /api/v1/projects/{project_id}` 直接执行项目归档目录删除（前端仍保留二次确认弹窗防误操作）。

---

## 2. 精确修改清单

### 2.1 `backend/src/wind_platform/api/projects.py`
1. 移除 `from wind_platform.services.admin_security import DeletePasswordError` 及不再使用的 `HTTPException` 导入。
2. 删除 `GET /api/v1/settings/delete-password` 路由（`delete_password_status`）。
3. 简化 `DELETE /api/v1/projects/{project_id}`：
   - 移除 `openapi_extra` 请求体密码声明、JSON 密码解析以及 `delete_password.verify(...)` 校验逻辑；
   - 直接调用 `await run_in_threadpool(request.app.state.project_archive.delete, project_id)`，返回 `{"deleted": True, "id": project_id}`；
   - 项目不存在时仍由全局异常处理返回 `404`；非法 `project_id` 仍拦截返回校验错误；
   - 保留 `originals/` 原始只读文件与全局 `report_history.jsonl` 审计日志不变。

### 2.2 `backend/src/wind_platform/main.py`
- 移除 `DeletePasswordGuard` 的导入与 `app.state.delete_password = DeletePasswordGuard(...)` 初始化。

### 2.3 删除不再使用的密码模块与 CLI 脚本
- 删除文件：`backend/src/wind_platform/services/admin_security.py`
- 删除文件：`scripts/set_admin_password.py`

### 2.4 `tests/test_project_archive.py`
- 移除 `admin_security` 导入以及与删除密码 / 403 / 429 / 503 限频相关的测试代码。
- 保留并更新项目删除测试：
  - `DELETE /api/v1/projects/{project_id}` 无需请求体密码即可直接返回 `200` 与 `{"deleted": True, "id": ...}`；
  - 确认 `data/engine/projects/{project_id}/` 目录已删除，但 `originals/{sha256}.bin` 与全局 `report_history.jsonl` 留痕保持完整（查询 `/api/v1/reports/history` 时 `project_exists=False`、`latest_report_available=False`）；
  - 删除不存在的项目返回 `404`；
  - 确认 `/api/v1/settings/delete-password` 已不存在（返回 `404`）。

---

## 3. 验收标准
1. 全仓库 `backend/`、`scripts/`、`tests/` 不再残留 `admin_security`、`DeletePasswordGuard`、`delete_password`、`AEOLUS_ADMIN_DELETE_PASSWORD` 引用。
2. `backend/src/wind_platform/report_templates/` 零改动。
3. 运行 `python scripts/check.py`（Ruff、`pytest`、ESLint、Prettier、`tsc -b && vite build`）全部通过且退出码为 `0`。
