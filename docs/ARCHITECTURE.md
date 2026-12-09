# 架构基线

采用单仓库、模块化单体，React / TypeScript 前端调用 FastAPI。
独立 Python 计算模块只处理标准化输入、参数和结果，不依赖 HTTP、数据库或 AI 服务。

## 当前实现（V0.2）

- `backend/src/wind_platform/main.py`：应用装配。
- `backend/src/wind_platform/api/`：健康、文件预览与解析、分析、相关性、长期统计、审核与变换、导出接口。
- `backend/src/wind_platform/core/`：纯计算、通道识别、标准与方法注册表；无HTTP依赖。
- `backend/src/wind_platform/services/`：输入阶段约束、时段和同期编排、派生版本、不可覆盖的本地存储。
- `frontend/src/api.ts`：客户端契约及响应校验。
- `frontend/src/App.tsx`：保留项目首页与导航，按项目组织工作区。
- `frontend/src/features/wind-workspace/`：四类资料、通道确认、分析配置、相关性、长期参考、处理工具、图表与规范库。
- `scripts/`：启动、检查；VS Code 任务调用相同脚本。
- 前端开发服务器将 `/api` 代理到本机后端，避免扩大 CORS 访问范围。
- API 只监听回环地址；无认证的开发基线不向公网发布。

## 随业务引入

当前先用独立存储适配器支持真实数据流，不提前创建空数据库表或占位迁移。
PostgreSQL / SQLAlchemy / Alembic、工程权限、大文件后台任务在后续引入。

规划中的PostgreSQL保存工程元数据、处理规则与成果索引；当前这些描述和版本存入独立JSON。
原始文件按SHA256独立留存，禁止覆盖；派生数据与运行快照使用新ID。
文件位置通过配置管理，业务层使用存储操作接口，避免依赖具体磁盘路径。
标准化数据集使用元数据 JSON 与列式 NPZ，按需读取 UTC 秒时间轴和通道。已有内联 JSON 可直接读取。配置和汇总接口只读新格式的元数据。

本阶段不实现 Redis、后台任务队列、AI 服务、计费与租户权限。
远程访问前必须实现认证、授权和工程归属检查；多租户上线前验证隔离。

## API

`GET /api/v1/health` 返回：

```json
{"status": "ok", "service": "aeolus-wra", "version": "0.1.0"}
```

此接口仅证明 API 进程可以响应，不检查数据库、存储、数据完整性或计算能力。
实际业务接口以OpenAPI文档`/docs`为准；方法与覆盖以`GET /api/v1/standards`为准。
同塔分段资料可通过 `POST /api/v1/datasets/merge` 生成新的不可变数据集，返回数据集摘要。
工程条件失败返回422与具体原因，未满足的独立输出组保持`unavailable`，不填正常数值占位。
完整率、密度、聚合及来源口径见[风资源方法说明](WIND_RESOURCE_METHODS.md)。

## 开发依赖约束

ESLint 与 TypeScript ESLint 的传递依赖 minimatch 暂时覆盖到 11.0.7 及以上的 11.x。
原因是 [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249)
披露的模式展开拒绝服务问题；修复起始版本为 11.0.1。
覆盖只影响开发工具，需通过 lint 和构建验证兼容性；上游采用修复版本后移除此覆盖。
