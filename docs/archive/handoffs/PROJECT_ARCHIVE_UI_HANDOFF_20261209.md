# 2026-12-09 · Codex · 项目管理中心界面批注

## 接续基线

Aeolus-Wra 的 `codex/assessment-review-annual-20261129` 分支，基线提交 `2f5b573`。本轮前端改动已用于本地预览，当前在工作区待提交。 [项目归档后端](PROJECT_ARCHIVE_BACKEND_HANDOFF_20261208.md)

## 开发前置条件

| 用户批注 | 处理结果 |
| --- | --- |
| 进行中的项目卡片、归档列表去掉最新报告下载按钮 | 卡片点「项目资料」，归档列表点「资料」，在弹窗通过「另存为」下载最新报告。 |
| 历史记录表格有文字和操作按钮被截断 | 长文件名可换行，操作列按内容留宽。窄窗口可以在表格内横向滚动。 |
| 「历史项目」改为「归档项目」 | 项目入口、列表标题和操作提示统一采用「归档项目」。报告生成流水仍称「历史记录」。 |

## 已实施与已验证

- 下载入口和列表布局位于 [ProjectArchiveCenter.tsx](../../../frontend/src/features/wind-workspace/ProjectArchiveCenter.tsx) 和 [projectArchiveCenter.css](../../../frontend/src/features/wind-workspace/projectArchiveCenter.css)。本轮涉及项目管理前端。
- ESLint、Prettier、TypeScript 类型检查和 Vite 构建通过。使用隔离测试项目检查了两处资料弹窗的「另存为」入口，并在 1400、816、700、390 像素宽度下检查表格布局。

## 待确认与接续

本次使用隔离数据检查界面，资料弹窗验证到下载按钮可见。
