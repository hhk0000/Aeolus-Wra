# Aeolus-Wra 开发接续入口

2026-12-22 · 可研第二章从 de3c9fc 接续，见[开发台账](docs/CHAPTER2_LEDGER.md)与[争议事项](docs/CHAPTER2_DECISIONS.md)。发现分歧、收到答复或验证结果时同步更新对应编号，保留历史。本地证据在 .local/handoffs/2026-12-22/ch2，尚未接入导出。

2026 年 12 月 16 日记录。中尺度评估长期分析合并与自定义统计时期已纳入 `main@a68a91e`，左侧目录树已纳入 `main@7ad3346`。基于 `7ad3346` 的本轮界面修订采用极简文档目录、统一状态点和固定起点联动终点的 1–20 年跨度选择，有效时期自动计算。具体改动及验证状态见项目修订台账，后续开发以最新 `origin/main` 为基准。

## 接手时先读

1. [安装和 Windows 入口](README.md)及[协作基线](AGENTS.md)。
2. [文档导航](docs/README.md)、[协作检索规则](docs/COLLABORATION.md)和[项目修订台账](docs/REVISION_LOG.md)。
3. [工程技术规则](docs/TECHNICAL_RULES.md)、[分析方法](docs/WIND_RESOURCE_METHODS.md)和[报告模板](docs/REPORT_TEMPLATES.md)。当前生产模板为 `mesoscale/1.3.7`。

## 本轮接续

- 2026-12-22 单塔同期对比与图表交互见 [第二章开发台账](docs/CHAPTER2_LEDGER.md)，默认配对选择见 [决策台账](docs/CHAPTER2_DECISIONS.md) C2-019。风压法继续暂缓。

- 项目归档和报告历史的等效小时、Windows 免安装启动适配与配套交接均已纳入基准。源码和免安装包的数据位置见根目录 README。
- 历次交接、实施计划及校审记录收录于[归档索引](docs/archive/README.md)。可查阅[整备前接续入口全文](docs/archive/handoffs/HANDOFF_HISTORY_THROUGH_20261210.md)及[中尺度报告校审记录](docs/archive/template-reviews/MESOSCALE_TEMPLATE_REVIEW_LOG.md)。
- 历史中尺度夹具完整快照位于 [GitHub 归档 Tag](https://github.com/hhk0000/Aeolus-Wra/tree/archive/mesoscale-fixtures-pre-cleanup-20261210/tests/fixtures/mesoscale)。测试继续从仓库读取保留的夹具。
- 接续前核对工作区与提交。运行 `scripts/check.py` 以及独立的前端 Vitest。原始测风数据和本机校审材料按项目红线保留。
