# 2026-12-02 · Codex · Windows 同事测试包

## 接续基线

- 基于 `codex/assessment-review-annual-20261129` 的本地提交 `8601a96`，内置风资源评估模板为 `mesoscale/1.3.7`。当前轮次添加了免安装启动适配，尚未提交或推送。
- 测试包输出到 `outputs/Aeolus-Wra-Windows-x64-20261202-8601a96.zip`。GitHub 的 SSH 代理连接失败，因此交付基于已核实的本地工作区。可用 `8601a96` 对照打包前的应用源码。

## 开发前置条件

| 事项 | 本次口径 | 原因与边界 | 位置 |
| --- | --- | --- | --- |
| 免安装启动 | Windows x64，解压后运行 `Aeolus-Wra.exe`，保留同目录 `_internal` | 前端和后端共用本机回环地址 `127.0.0.1:18763`，默认浏览器打开。源码启动仍使用原默认端口。 | `scripts/offline.py` |
| 数据隔离 | 测试包自带运行时、构建后的前端、模板、通道规则和风压表。导入文件和计算快照按用户写入 `%LOCALAPPDATA%\Aeolus-Wra\data`。 | 发布文件与项目资料分开，浏览器内的项目列表仍按地址和浏览器配置文件保存。 | `scripts/offline.py`、`backend/src/wind_platform/services/store.py` |
| 计算和报告 | 复用本地基线的现有计算、界面和 1.3.7 模板。 | 本轮改动集中于 Windows 启动及资源定位。 | `backend/src/wind_platform`、`frontend` |

## 构建

在仓库根目录使用项目 `.venv` 和已安装的前端依赖。在 PowerShell 终端直接执行以下命令。

```powershell
npm.cmd --prefix frontend run build
.venv/Scripts/python.exe -m pip install --target .local/packaging-tools pyinstaller==6.16.0 pyinstaller-hooks-contrib==2026.10
$env:PYTHONPATH = (Resolve-Path '.local/packaging-tools').Path
$packageData = @(
  '--add-data', "$((Resolve-Path 'frontend/dist').Path):frontend/dist",
  '--add-data', "$((Resolve-Path 'backend/src/wind_platform/core/channel_rules.json').Path):wind_platform/core",
  '--add-data', "$((Resolve-Path 'backend/src/wind_platform/services/pressure_stations.txt').Path):wind_platform/services",
  '--add-data', "$((Resolve-Path 'backend/src/wind_platform/report_templates').Path):wind_platform/report_templates"
)
.venv/Scripts/python.exe -m PyInstaller --noconfirm --onedir --name Aeolus-Wra `
  --icon (Resolve-Path 'assets/branding/aeolus-wind.ico').Path --paths backend/src `
  --collect-submodules uvicorn --collect-submodules scipy._external.array_api_compat.numpy `
  --collect-data tzdata @packageData --distpath .local/windows-preview-8601a96/dist `
  --workpath .local/windows-preview-8601a96/build --specpath .local/windows-preview-8601a96 `
  scripts/offline.py
```

把 `dist/Aeolus-Wra` 整个目录连同使用说明和依赖许可证打成 ZIP。注意 SciPy 的 NumPy 兼容层在运行时动态载入 `fft`，需要上面的显式收集参数。

## 已实施与已验证

- `.venv/Scripts/python.exe scripts/check.py` 通过，后端 156 个测试通过，前端 lint、格式及生产构建通过。
- 对最终 ZIP 做完整性检查，并从含中文和空格的新路径解压启动。运行环境的 PATH 只保留 Windows 系统目录，数据写入测试专用目录。已验证首页与静态资源、风压查询、模板下载、模拟 2025 年 1 h TXT 上传和分析、自动 73 组五日雷暴计算、120 m 反推分级及 Word 导出。导出报告中 11 张内嵌图片宽度均为 14 cm。

## 待确认与接续

- 测试包为未签名的 Windows 可执行程序。其他电脑上的终端防护策略、默认浏览器设置及 Word/WPS 的显示由同事试用确认。
