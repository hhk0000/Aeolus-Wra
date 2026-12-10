# Aeolus-Wra 风资源自动化分析平台

Aeolus-Wra 面向风资源工程人员，在 Windows 本机完成资料导入、风况分析、图表和报告交付。项目资料、原始文件、派生数据和运行成果保存在本机。

## 当前能力

- 导入实测及参考测风资料，自动预览通道、采样间隔和时区，支持通道确认与同塔资料拼接。
- 查看风况、质量审核、同期对比、相关性、长期参考和交互图表，保存独立的处理与分析成果。
- 开展中尺度风资源评估，配置轮毂高度、密度、极值、机组发电量和敏感性，并导出 Word。当前内置中尺度模板为 `1.3.7`。
- 按项目整理资料，保留每个项目的最新报告并查询全局报告生成记录。

## 5 分钟安装

准备 Git、Python 3.12、Node.js 22.12 或更新版本，以及仓库访问权限。已具备这些工具时，按以下步骤安装。首次下载时间取决于网络。

```powershell
git clone git@github.com:hhk0000/Aeolus-Wra.git
cd Aeolus-Wra
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend/requirements-dev.lock.txt
.\.venv\Scripts\python.exe -m pip install --no-deps -e backend
npm.cmd --prefix frontend ci
npm.cmd --prefix frontend run build
.\Start-Aeolus-Offline.cmd
```

浏览器自动打开 [本机平台](http://127.0.0.1:5173/)。保留启动窗口，退出时按 Ctrl+C。若单位网络要求代理，请为依赖安装命令配置本机代理。Windows 下使用 `npm.cmd` 和项目自己的 `.venv`。

## 两种 Windows 入口

| 入口 | 启动方式 | 本机地址 | 默认数据目录 |
| --- | --- | --- | --- |
| 源码离线版 | 安装依赖并构建前端后，运行仓库根目录的 `Start-Aeolus-Offline.cmd` | `http://127.0.0.1:5173/` | 仓库内 `data/engine` |
| Windows x64 免安装包 | 解压同事测试包，保留 `_internal`，运行 `Aeolus-Wra.exe` | `http://127.0.0.1:18763/` | `%LOCALAPPDATA%\Aeolus-Wra\data` |

两个入口都在本机提供前端和 API。需要覆盖默认数据目录时使用 `AEOLUS_DATA_DIR`。两处默认目录各自保存项目及报告。头像、主题和部分旧配置随浏览器配置文件及访问地址保存。切换入口或电脑前，请先确认原项目的存储目录和浏览器配置文件。

测风原件保持原样，清洗及订正产物独立保存。实际工程数据、密钥和导出成果留在本机。当前使用本地文件存储，安装无需 PostgreSQL。规范库的外部链接需要联网。

## 开发、检查和构建

```powershell
.\.venv\Scripts\python.exe scripts/dev.py
.\.venv\Scripts\python.exe scripts/check.py
npm.cmd --prefix frontend run test
npm.cmd --prefix frontend run build
```

开发服务默认使用前端端口 `5173` 和后端端口 `8000`，可访问 [后端健康检查](http://127.0.0.1:8000/api/v1/health) 和 [开发 API 文档](http://127.0.0.1:8000/docs)。`scripts/check.py` 执行 Ruff、后端全量测试、前端 lint、格式、类型检查和构建。Vitest 通过独立命令执行。

## 文档入口

- [文档导航](docs/README.md)
- [开发接续入口](HANDOFF.md)
- [项目协作基线与工程红线](AGENTS.md)
