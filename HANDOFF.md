# Aeolus-Wra 开发接续入口

更新于 2026 年 12 月 16 日。最新改动基于 `main@c73dd6f` 完成，工作分支 `split_wind_resource_module`：仅针对「风资源中尺度数据评估」板块，将「长期分析」并入「风资源分析」（左侧精简为 3 项，风资源分析内分「1. 长期分析」「2. 代表年分析」两子板块），并新增长期分析自定义具体时期接口与全链路联动。

## 接手时先读

1. [安装和 Windows 入口](README.md)及[协作基线](AGENTS.md)。
2. [文档导航](docs/README.md)、[协作检索规则](docs/COLLABORATION.md)和[项目修订台账](docs/REVISION_LOG.md)。
3. [工程技术规则](docs/TECHNICAL_RULES.md)、[分析方法](docs/WIND_RESOURCE_METHODS.md)和[报告模板](docs/REPORT_TEMPLATES.md)。当前生产模板为 `mesoscale/1.3.7`。

## 本轮接续

- 项目归档和报告历史的等效小时、Windows 免安装启动适配与配套交接均已纳入基准。源码和免安装包的数据位置见根目录 README。
- 历次交接、实施计划及校审记录收录于[归档索引](docs/archive/README.md)。可查阅[整备前接续入口全文](docs/archive/handoffs/HANDOFF_HISTORY_THROUGH_20261210.md)及[中尺度报告校审记录](docs/archive/template-reviews/MESOSCALE_TEMPLATE_REVIEW_LOG.md)。
- 历史中尺度夹具完整快照位于 [GitHub 归档 Tag](https://github.com/hhk0000/Aeolus-Wra/tree/archive/mesoscale-fixtures-pre-cleanup-20261210/tests/fixtures/mesoscale)。测试继续从仓库读取保留的夹具。
- 接续前核对工作区与提交。运行 `scripts/check.py` 以及独立的前端 Vitest。原始测风数据和本机校审材料按项目红线保留。
