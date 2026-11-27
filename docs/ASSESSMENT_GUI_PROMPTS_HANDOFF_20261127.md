# 2026-11-27 · Gemini · 评估界面必填提示、雷暴法状态与重算校验

## 接续基线

- 仓库：`D:\HHK_WORK\3-AI 开发\风资源自动化分析平台`
- 基线分支与提交：`codex/assessment-hourly-storm-density-20261127 @ 991ce50`（标签 `report-mesoscale/template-v1.3.5`）
- 当前分支：`gemini/assessment-gui-prompts-20261127`（本轮纯前端交互优化，未修改后端计算逻辑与内置 Word 模板 `mesoscale/1.3.5`，未推送远端）
- 回退引用：`991ce50`（或 `report-mesoscale/template-v1.3.5`）

## 开发前置条件

| 事项 | 确认的口径与依据 | 原因 | 边界与表现 | 代码位置 |
| --- | --- | --- | --- | --- |
| 轮毂空气密度手填提示 | 2026-11-27 `991ce50` 暂停等温推算，异高时轮毂密度必填 | 避免用户填写异高轮毂高度后提交按钮静默置灰、不知原因 | 异高时标签显示行内「必填」徽标，未填或不在 `(0, 3)` 区间标红框并说明已暂停等温推算；同高保持选填 | `frontend/src/features/wind-workspace/MesoscaleWorkspace.tsx` |
| 五日雷暴法启用条件 | `mesoscale/1.3.5` 采用完整自然年 1 h 风速序列 + 手填 `C₁`/`C₂` | 主资料为 10 min、高度不一致或分析年缺测时原界面无解释 | 勾选后顶部显示一行实时状态条（就绪为绿色，不满足时按优先级逐项指明缺 1 h 文件、高度不一致、缺测年或漏填系数），`C₁`/`C₂` 标必填与红框校验 | `frontend/src/features/wind-workspace/MesoscaleWorkspace.tsx` |
| 导出前重算与旧版拦截 | 交接文档要求计算版本 `calculation_version = 3`，旧成果须重算后导出 | 原 Page 2 仅拦截 `undefined`（漏放 v1/v2），Page 3 未校验版本且未区分「未分析」与「改配置需重算」 | 统一 `REQUIRED_CALCULATION_VERSION = 3`，Page 2/3 同步校验；旧成果或配置改动后以行内提示条（无弹窗）拦截导出并引导返回重算；配置页 `!canRun` 时在按钮上方汇总待完善项 | `frontend/src/features/wind-workspace/MesoscaleWorkspace.tsx`、`workspace.css` |

## 已实施与已验证

- 仅修改前端 `MesoscaleWorkspace.tsx` 与 `workspace.css`，全部采用克制的行内提示与状态条（无弹窗），不改变后端接口与 `mesoscale/1.3.5` 模板。
- 验证命令与结果：
  - `cd frontend && npm.cmd run build`：`tsc -b && vite build` 通过（`1.06s`，0 报错）；
  - `eslint src/features/wind-workspace/MesoscaleWorkspace.tsx`：0 error，0 warning；
  - `prettier --write`：格式化校验通过。
- 未测范围：后端未改动，未重跑 150 项 Python 测试；本地离线服务如仍在运行需刷新浏览器加载新版 `frontend/dist`。

## 待确认与接续

- 当前无阻断分歧；如需合入 `codex/assessment-hourly-storm-density-20261127` 或 `main`，可直接快进合并 `gemini/assessment-gui-prompts-20261127`。
