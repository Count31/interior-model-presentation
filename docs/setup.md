# 制作环境（第一次需要时才安装）

技能目录包含 `package.json` 与 `pnpm-lock.yaml`，用已安装 Node.js（支持 WebAssembly）与 pnpm 执行 `pnpm install --frozen-lockfile --ignore-scripts`。已有 `node_modules` 时直接复用，不每个项目安装。DSH 的 `load_workspace_dependencies` 可查当前自带 Node 和 pnpm，不复制别的电脑路径。

- Python：需要 PyMuPDF、Shapely、Matplotlib（PDF 图层、截面和 1:1 叠图）；先执行 `python -c "import pymupdf, shapely, matplotlib"`。仅缺失时在选定环境内安装 `python -m pip install pymupdf shapely matplotlib`。可用既有虚拟环境；不要把旧电脑 `.python` 目录写作固定依赖。
- Chrome/Chromium：本地截图与交互验收使用 `CHROME_PATH` 指向本机可执行文件。白模脚本 Windows 上可设置 `CAD_SWIFTSHADER=1` 作无头软件渲染；实际硬件性能不能由此推断。
- 无需 Blender：常规 FBX/OBJ 用内置网格简化器，只有特殊修复才考虑其他工具。观看 GLB 双击成品只需浏览器；PDF 白模目录通过静态 HTTP 打开。

先检查环境，仅为缺的功能安装依赖。不要将 `node_modules`、运行时、缓存、旧项目或截图集打包进技能源码发布包。
