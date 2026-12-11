# 室内交互汇报 Skill

把带图层的室内平面 PDF，或已有的 FBX／OBJ 模型与配套平面图，做成可在浏览器中查看的交互式汇报。可以旋转模型、切换楼层和顶视、查看日夜效果。使用已有模型时，还可以按楼层查看平面图，并在对应房间打开效果图。

作者与维护：**伯珏的ai小屋** · [小红书](https://xhslink.cn/o/9KQS4VG0UHE) · [抖音](https://v.douyin.com/11TVFyI8Kuo/) · [B 站](https://b23.tv/A8SnVpT)

## 准备哪些文件

| 你有的资料 | 可以制作什么 |
| --- | --- |
| 带图层的矢量 PDF | 从图纸提取墙体、门窗和家具等信息，核对比例和楼层标高后生成交互白模。 |
| FBX／OBJ ＋ 带图层的矢量 PDF | 保留已有模型的造型，按平面图校准、查重并补齐能确认的缺项，生成交互网页和单文件离线版。 |
| 房间效果图（可选） | 在已有模型的汇报网页里，按房间关联用户提供的效果图。 |

请优先从制图软件导出保留图层、线条可选中的矢量 PDF。扫描件和没有可用命名图层的 PDF 无法走自动提取流程。平面图无法确认的层高、窗台高度和家具细节，需要结合补充资料核对，或明确标为展示假设。

## 在 DeepSeek Harness 中安装

1. 下载并解压源码包，找到包含 `SKILL.md` 的 `interior-model-presentation` 文件夹。
2. 将整个文件夹放进 DSH 用户技能目录。默认位置是 `~/.dsh/skills/`，其中 `~` 指你的 Windows 用户主目录。若设置了 `DSH_HOME`，放到该目录下的 `skills/`。安装后应能在 `skills/interior-model-presentation/SKILL.md` 找到入口文件。
3. 将图纸、模型和图片放进工作区的项目文件夹。在 DSH 对话中指定该文件夹并调用技能。

> 使用 `interior-model-presentation` 读取工作区 `项目A/inputs/` 里的两层平面图、FBX 模型和房间效果图，制作交互汇报，交付可双击打开的离线网页。

> 使用 `interior-model-presentation` 读取 `项目A/inputs/` 里的带图层矢量 PDF，生成可以切换楼层的交互白模。

## 首次制作需要的环境

制作时使用 Node.js、pnpm 和 Python。源码包提供了依赖清单，首次制作时安装所需依赖即可，换一套模型或平面图可以沿用同一环境。自动截图和交互验收使用本机已安装的 Chrome 或其他兼容的 Chromium 浏览器，可通过 `CHROME_PATH` 指定浏览器位置。详见[制作环境说明](docs/setup.md)。

## 如何打开成品

- **已有 FBX／OBJ 的汇报**：双击交付的单文件 `.html`，用 Edge 或 Chrome 打开即可。只查看这种成品时，无需安装技能、Python 或 Node.js。
- **仅用 PDF 生成的白模**：保留完整的白模项目目录。从技能目录运行下面的命令，将 `白模项目目录` 换成实际路径，再用浏览器打开 `http://127.0.0.1:8780/`。关闭预览时，在终端按 `Ctrl+C`。当前白模流程交付网页目录，支持在浏览器预览，暂未提供可导入建模软件的导出文件。

  ```powershell
  node pdf-white/scripts/serve.mjs "白模项目目录"
  ```

## 详细文档

- [技能入口与工作流程](SKILL.md)
- [从带图层的 PDF 生成白模](docs/pdf-handoff.md)
- [处理已有 FBX／OBJ 模型](docs/model-workflow.md)
- [项目数据与交互配置](docs/project-data.md)

## 许可

本 Skill 免费公开源码，可以用于商业项目并收费交付生成的项目成品。未经授权，不得收费分发 Skill 或将其纳入付费合集。分享 Skill 时请保留许可、作者署名、主页链接和第三方声明，含模板的成品网页请保留角落署名、主页链接和防转卖提示。具体条款见[发布许可](LICENSE)。内置白模模块的上游代码沿用其 [MIT 许可](pdf-white/LICENSE)。
