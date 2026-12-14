# PDF 建模模块（修改版）

本目录只负责 PDF 取层、几何生成、校验和叠图。`data/white.json` 是中间数据。按 [PDF 交接](../docs/pdf-handoff.md) 交给根目录 `scripts/import_model.mjs`。所有页面、交互和离线导出都由根目录主题模板负责。

矢量提取、网格、家具、校验、叠图以及 `templates/` 中的建模代码源自 `cad-to-3d-white-model`，保留其 [MIT 许可](LICENSE)。本修改版去除独立白模网页入口，调整了门窗框架、单件家具、图层审核和中间数据交接。维护者原创部分适用[发布许可](../LICENSE)。
