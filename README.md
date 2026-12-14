# 室内交互汇报 Skill

**[直接下载修复版 Skill（ZIP）](https://github.com/Count31/interior-model-presentation/releases/latest/download/interior-model-presentation.zip)**　·　[查看版本说明](https://github.com/Count31/interior-model-presentation/releases/latest)

升级时请先备份并移出旧版技能目录，再放入解压后的完整文件夹，避免保留旧的白模网页入口。

带命名图层的矢量 PDF 可以直接作为输入。白模模块只负责提取与建模。它生成的模型和已有 FBX／OBJ 都进入同一个室内汇报模板，支持房间点选、艺术配色、楼层切换、日夜、顶视、平面图和离线查看。只对超过 1500 三角面的已确认非结构单体尝试减面，保留门窗结构与洞口。

作者与维护：**伯珏的ai小屋** · [小红书](https://xhslink.cn/o/9KQS4VG0UHE) · [抖音](https://v.douyin.com/11TVFyI8Kuo/) · [B 站](https://b23.tv/A8SnVpT)

## 准备哪些文件

| 你有的资料 | 可以制作什么 |
| --- | --- |
| 带图层的矢量 PDF | 从图纸提取墙体、门窗和家具等信息，核对后生成主题交互汇报和单文件离线版。 |
| FBX／OBJ ＋ 带图层的矢量 PDF | 保留已有模型的造型，按平面图校准、查重并补齐能确认的缺项，生成交互网页和单文件离线版。 |
| 房间效果图（可选） | 在汇报网页里，按房间关联用户提供的效果图。 |

请优先从制图软件导出保留图层、线条可选中的矢量 PDF。扫描件和没有可用命名图层的 PDF 无法走自动提取流程。平面图无法确认的层高、窗台高度和家具细节，需要结合补充资料核对，或明确标为展示假设。

## 在 DeepSeek Harness 中安装

1. 下载并解压源码包，找到包含 `SKILL.md` 的 `interior-model-presentation` 文件夹。
2. 将整个文件夹放进 DSH 用户技能目录。默认位置是 `~/.dsh/skills/`，其中 `~` 指你的 Windows 用户主目录。若设置了 `DSH_HOME`，放到该目录下的 `skills/`。安装后应能在 `skills/interior-model-presentation/SKILL.md` 找到入口文件。
3. 将图纸、模型和图片放进工作区的项目文件夹。在 DSH 对话中指定该文件夹并调用技能。

> 使用 `interior-model-presentation` 读取工作区 `项目A/inputs/` 里的两层平面图、FBX 模型和房间效果图，制作交互汇报，交付可双击打开的离线网页。

> 使用 `interior-model-presentation` 读取 `项目A/inputs/` 里的带图层矢量 PDF，按原主题生成可以切换楼层、进入房间和查看平面图的离线交互汇报。

## 首次制作需要的环境

制作时使用 Node.js、pnpm 和 Python。源码包提供了依赖清单，首次制作时安装所需依赖即可，换一套模型或平面图可以沿用同一环境。自动截图和交互验收使用本机已安装的 Chrome 或其他兼容的 Chromium 浏览器，可通过 `CHROME_PATH` 指定浏览器位置。详见[制作环境说明](docs/setup.md)。

## 如何打开成品

双击交付的 `.html`，用 Edge 或 Chrome 即可离线查看。成品已嵌入模型、截面、平面图和可用的房间图片。查看时无需安装技能、Python、Node.js 或启动服务器。

## 详细文档

- [技能入口与工作流程](SKILL.md)
- [从带图层的 PDF 建模并接入汇报](docs/pdf-handoff.md)
- [统一制作与验收](docs/model-workflow.md)
- [项目数据与交互配置](docs/project-data.md)

## 许可

本 Skill 免费公开源码，可以用于商业项目并收费交付生成的项目成品。未经授权，不得收费分发 Skill 或将其纳入付费合集。分享 Skill 时请保留许可、作者署名、主页链接和第三方声明，含模板的成品网页请保留角落署名、主页链接和防转卖提示。具体条款见[发布许可](LICENSE)。内置白模模块的上游代码沿用其 [MIT 许可](pdf-white/LICENSE)。
