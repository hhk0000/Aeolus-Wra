# AGENTS.md — Aeolus-Wra 协作基线

> 状态：V0.1 草案，仅记录**已核实的事实**。完整的协作规则（代码规范、权限边界、
> 提交规范等）待项目负责人批准后再补充，本文件之外的假设一律无效。

## 1. 项目

- 中文名：风资源自动化分析平台
- 英文名 / 仓库名：Aeolus-Wra
- **唯一正式协作仓库**：[hhk0000/Aeolus-Wra](https://github.com/hhk0000/Aeolus-Wra)
  - SSH 地址：`git@github.com:hhk0000/Aeolus-Wra.git`
  - 仓库已建立并持续维护，默认分支为 `main`。本次整备从 `codex/backend-optimization-20261209` 的 `5d54134` 接续。
- 本地工作区：`D:\HHK_WORK\3-AI 开发\风资源自动化分析平台`

## 2. 本机环境事实（2026-11-11 实测）

| 项目 | 事实 |
|---|---|
| Git | `git 2.56.0.windows.4` 可用（init / add / commit / ls-remote / clone 均验证通过） |
| GitHub | SSH 认证成功，账号 `hhk0000`；经 `ssh.github.com:443` + 本地代理隧道 |
| 代理 | `127.0.0.1:7897`；pip、npm 访问外网需显式指定 |
| PowerShell | 执行策略为 Restricted，**禁止依赖 `.ps1` 脚本**，自动化用 `.py` 或 `.cmd` |
| Python | 系统 3.12.10；项目必须使用独立 `.venv`，**不得直接复用 DSH 运行时解释器** |
| Node | node 26.13.0 / npm 11.20.0（`npm.ps1` 不可用，须用 `npm.cmd`） |
| 数据库 | PostgreSQL 18 本机已安装，服务 `postgresql-x64-18` 运行中 |

## 3. 红线（先行生效）

- 不虚构执行结果、不虚构其他 AI 的工作状态、不虚构外部工具的权限。
- 原始测风数据不可变；任何清洗、订正产物写入独立目录。
- 未经批准不得修改已通过黄金测试验证的工程计算方法。
