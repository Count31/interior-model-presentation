# 项目数据接口与运行

模板按HTTP从 `data/project.json` 读取项目，模型使用同目录静态GLB。可使用任意本地静态服务器；Three.js 0.172.0放在 `lib/three/build` 与 `lib/three/examples/jsm`。

## 项目配置

```json
{
  "title":"项目名称",
  "subtitle":"项目说明",
  "model":"data/model.glb",
  "floorY":0,
  "cutHeight":1.5,
  "palette":{"paper":"#f1eee4","ink":"#272c2a","base":"#e7e2d5","ochre":"#b98245","blue":"#607e89","clay":"#ac6854","sage":"#879488"},
  "rooms":[{"id":"living","name":"客厅","en":"LIVING ROOM","polygon":[[0,0],[4,0],[4,5],[0,5]],"description":"项目介绍","materials":[{"name":"展示色","color":"#b98245","note":"艺术配色，非材质认定"}],"images":[],"view":{"azimuth":45,"elevation":38}}],
  "objects":{"MeshName":{"kind":"wall","colorKey":"base","outline":true}},
  "caps":"data/caps.json"
}
```

- `rooms[].polygon` 是室内轮廓（3—32 点），用于点选、照明和普通家具。`cropPolygon` 可单独提供沿实测周墙外侧的轮廓（3—64 点），供墙、门窗和地面裁切；`cropKeep` 列同层已核实的嵌柜等网格名，只在该房间使用外轮廓。没有 `cropPolygon` 的旧项目继续使用 `polygon`。
- `window-frame` 为不透明实体窗框，`glass` 为日夜都保持透明中性的玻璃。按实际材质面组分开导入，整扇门窗不得直接标为玻璃。`plant` 在普通顶视也保留绿植色，推荐用少量低面冠幅体块和花盆。
- 用 `ceiling` 标记确认属于吊顶的源网格；默认导入，只在多层整栋全景显示，分层、顶视、单层或房间均隐藏。可在项目导入配置明确设 `omitCeilings: true`，跳过的网格列入 `omittedCeilings`；楼板不属于吊顶。
- 整栋全景和爆炸分层保留全高，单房间也不做水平剖切。单层总览（单层项目首页、顶视或多层项目中选中某一层）统一在 `floorY + 1.5` 剖切所有网格及轮廓线，包括家具、固定柜体和嵌柜。可在相应截面数据中加入 `interiorCaps`（元素为 `{outer,holes,colorKey}`），为闭合家具轮廓补实体截面。旧项目的 `cutAll` 不再参与判断；`cutHeight` 可省略，填写时固定为 `1.5`。如旧截面用了其他高度，重新导入生成 `wall-sections.json` 并运行封口脚本。
- 原材质被展示材质取代，colorKey取palette键。
- outline:false适用于减面后折痕碎线多的软装，保留其表面；不能把它当作减面。
- view角度单位为度。
- images支持相对图片URL字符串或{src,caption}。资料文字经textContent显示。
- caps文件为{height,loops:[[[x,z],...],...]}，来自实际墙体截面。

## 楼层平面图

`plans` 可选，以 `levels[].id` 为键；单层项目的键为 `default`。每层填写根据外轴线和轴号裁好的透明 PNG，`src` 是项目内相对路径，`label` 可省略：

```json
{"plans":{"1F":{"src":"data/1F-plan.png","label":"一层平面图"}}}
```

图纸由同一网页主题提供背景，缩放只改变显示比例。可编辑版直接读取 PNG，双击离线版由导出器内嵌。没有图纸时，不显示视图切换。

## 导入配置

`import_model.mjs input.fbx projectDir [import.json]`

import.json含scale、offset:[x,y,z]、cutHeight、objects、supplements、fixtures。objects按原模型名称覆盖AI审核后的kind/colorKey/outline，脚本自动分类只是候选。

- FBX无显式scale时读取UnitScaleFactor，转米为factor*.01；OBJ必须显式scale。
- 顶点世界变换会烘焙入GLB；原层级用于识别，但交付静态模型不依赖动画或骨骼。
- 输出source/model-import.json含源hash、单位、对象、面数、原材质名称提示、加载警告；真实源材质不用于渲染。
- supplements门：{id,a:[x,z],b:[x,z],height,thickness,kind,colorKey,evidence,assumptions}。当前生成静态门扇体块，不默认实现开合动画。
- fixtures洁具：平面派生的type/center/size/angle以及证据；花洒必须提供wall_mount_world/head_center_world/head_diameter_m，不能靠固定坐标回退。
- 逐房间按平面图与模型查重并补齐所有可确认缺项，包括家具、固定柜体、设备、洁具及门窗。保留图面依据、位置、尺寸、朝向及必要假设，原图无法支持的精细造型不加入。
- `additions` 用于通用补建。一个构件可以组合多个盒体 `box` 和圆柱 `cylinder`；尺寸单位为米，`origin` 是世界坐标 `[x,y,z]`，`center` 是部件相对该原点的坐标，`size` 为 `[宽,高,深]`。`angle` 为度，正值将局部 +X 转向 +Z，默认为 0。`origin` 已是对齐后的世界位置，不会再应用源文件的 `scale` 或 `offset`。

例如平面图明确有、模型里缺少的桌子：

```json
{
  "additions": [
    {
      "id": "living-table",
      "label": "起居区圆桌",
      "evidence": "平面图 A-01，起居区圆桌符号",
      "assumptions": "桌面高度按 0.75 m 作汇报示意，非施工尺寸",
      "origin": [2.4, 0, 3.2],
      "parts": [
        {"shape":"cylinder","center":[0,0.725,0],"size":[0.9,0.05,0.9],"colorKey":"ochre"},
        {"shape":"cylinder","center":[0,0.35,0],"size":[0.18,0.7,0.18]}
      ]
    }
  ]
}
```

把以上字段合入项目 `source/import.json`，照常运行导入命令。脚本将补建部件写入网页使用的 GLB，同时在 `source/model-import.json` 标记 `added`、`additionId` 和图面依据。生成或更新网页配置时，把导入报告的 `objects` 同步到 `data/project.json`；验收脚本会检查两处记录和 GLB 节点。部件默认 `kind: furniture`，与墙体一起参与单层裁切；按实际用途可指定 `wall`、`door`、`glass` 或 `floor`。新的配置不影响已使用 `supplements` 或 `fixtures` 的项目。

## 夜景光源

先对齐该层照明／天花图与模型，在对应房间的 `lights` 录入实际灯位。缺少灯位图时，只在可以从平面定位房间及具体功能点的地方录入 `inferred` 展示光，并记录推定依据。无依据留空，夜景保留基础环境光：

```json
{"lights":[{"position":[2,2.4,1.8],"range":4.6,"intensity":1.4,"type":"down","color":"#FFD8A8","source":"plan","evidence":"天花灯位图 L-01，客厅灯具 D03"}]}
```

- `position` 为模型世界坐标 `[x,y,z]`（米），XZ 须在对应房间轮廓内，Y 按该层楼地面及实际安装标高换算；楼层展开时自动跟随该层。
- `source` 为 `plan`（图示灯位）或 `inferred`（按图示功能点推定）；`evidence` 填写图号／页码和具体符号或功能点。已有项目的灯位需要补齐依据，并在夜景顶视叠图中查错层、跨房间和墙上误置。
- `range` 为光照衰减范围（米，大于 0.15），`intensity` 是展示亮度（大于 0、至多 4）；每层最多 12 盏。`down`（默认）偏向地面和家具上表面，`ambient` 用作不强调向下的局部补光。
- 夜景光受房间轮廓约束，仅照亮所属楼层的模型表面，既有白天模式不启用。用于汇报氛围与空间层次，不计算施工照度和实时遮挡阴影。

## 多层项目

单层继续用现有 `floorY`、`rooms` 和 `{height,loops}` 格式。多层时，在 `source/import.json` 和 `data/project.json` 里都写明确的楼层标高：

```json
{
  "levels": [{"id":"l1","name":"一层","floorY":0},{"id":"l2","name":"二层","floorY":3.3}],
  "cutHeight": 1.5,
  "levelGap": 2.4
}
```

- 楼层 ID 和标高不可重复；按实际标高排序。`levelGap` 是爆炸视图每层额外增加的间距（米），只写网页配置即可，默认 2.4 m。
- 每个源网格在 `objects` 明确写 `levelId`，每个房间和补建构件也要有 `levelId`。跨层楼梯、幕墙或挑空构件先按实际分段或审核归属，不按物体中心猜。
- 房间轮廓仍采用项目世界 XZ 坐标。楼层对象隔离与房间裁切分别处理。多层补门的 `y` 为距该层地面高度，洁具放在该层地面，通用 `additions.origin` 继续采用世界坐标。
- 多层导入输出 `wall-sections.json` 为 `{levels:[{id,height,sections}]}`，每层的 `height` 是 `floorY + 1.5`。剖切脚本生成对应的 `{levels:[{id,height,loops,area}]}`，网页在爆炸分层时一起平移模型和该层剖口。
- 页面默认建筑完整视图；爆炸分层按楼层展开，点模型或楼层目录进入，房间只能从对应楼层打开。可用 `?explode=1`、`?level=l2` 或 `?night=1` 直达预览状态。

## 工具与依赖

Node 依赖：three@0.172.0、meshoptimizer（只用于导出减面）、puppeteer-core。Python几何封口依赖shapely，PDF分析可用pymupdf。默认制作流程不依赖 Blender：Node.js 和 Meshoptimizer 负责网格简化与 GLB 导出；需要生成剖切封口时使用 Python 和 Shapely。只有特殊模型预处理才考虑 Blender。打开已导出的双击版只需浏览器。

- Blender 减面脚本可附加 `config.json`：`objects` 提供已审核的类别，`keep` 点名保护网格，`boxProxies` 点名允许替换为体块的软装，`decimate` 允许审核过的灯饰或家具按轮廓进一步精简。Blender 输入、输出和报告路径必须不同。
- `import_model.mjs` 根据源三角面数检测高面网格，默认将已在 `objects` 标为 `furniture` 且 **超过 1,000 三角面**的物体用 Meshoptimizer 简化到 **不超过 100 面**，无需 Blender。保留主要斜面、弧线、开口和外沿。沿用 `boxProxyMinTriangles` 调整门槛，设为 `false` 仅关闭自动简化；`boxProxies` 仅用于主动指定的 12 面方块，`objects[name].keepGeometry: true` 可保留指定原几何，不影响显式点名。
- 高面构件还未分类时，导入报告标记 `needs-classification`，验收会报错，避免把合并的结构或跨房间网格误换成盒体。已分类的墙、楼板、门窗等保留原轮廓。体块优先沿用原网格方向；如会撑大世界坐标下的占地，则以实测范围为准。
- 原高面几何只在导出时参与简化，不加入 GLB；简化结果只保留实际使用的顶点。验收核对普通简化件不超过 100 面、点名方块为 12 面。离线 HTML 和 ZIP 使用同一 GLB，原始 FBX/OBJ 单独保留。

建议命令顺序：

1. 检查原模型与平面，写项目import/房间对齐数据。
2. 统计高面构件并核对类别；合并了多个物体或损坏的源网格才考虑先用 Blender 拆分或修复。
3. 用 import_model.mjs 直接完成保形简化、转换及补建，核对源模型单位。
4. 运行build_caps.py projectDir，生成真实墙截面封口。
5. 写data/project.json并复制templates与lib。
6. 启动静态服务，运行capture.mjs URL screenshotsDir。
7. 亲自看图，进行鼠标和触屏交互回归；结果和未验证内容随项目交付。

Windows路径、Blender位置、Node/Python可执行文件从当前环境查明，不复制旧项目的绝对路径。

## 浏览器验收接口

window.__presentation提供ready、state、rooms、selectRoom(id|null)、hoverRoom(id|null)、setView('overview'|'top')、setColorMode(bool)、setNight(bool)、settle()、diagnostics及camera/scene/renderer。

API方便自动验收但不能替代真实鼠标点击与看图。截图生成后必须读图。
