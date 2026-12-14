# 带图层 PDF 到主题汇报

`pdf-white/` 仅生成并核对建筑几何。始终由根目录 `templates/` 负责成品页面。下列中间目录与交付项目分开放，模型、截面、图纸和配置都进入主模板。执行技能时由助手准备审核数据，用户只给有命名矢量图层的 PDF 即可起步。

1. 用 `python <技能>/pdf-white/scripts/prepare_pdf.py <输入.pdf> <项目>/source/<层>-vectors.json --page <从1开始的页码>`。第一次生成矢量和指纹，下次相同源文件、页码、提取器和输出校验值直接复用。命令只回 `box`、`rotation`、图层计数及路径；需要看图时才开目标页或局部。返回 2 表示没有可用命名矢量图层，不能把 `_default` 当结构或家具层。普通 PDF 和扫描件请补保留图层、可选中的矢量 PDF。
2. 用实际图层名分别标结构、窗、门、家具、柜体、设备、楼梯和绿植。矢量是未乘页旋转的 PDF 页坐标，`rotation` 另报；同一变换只应用一次。按图纸尺寸和至少三个独立特征核对比例、方向与镜像，统一 `+X` 图右、`+Z` 图下、`+Y` 向上。多层核对楼梯、电梯井、楼板孔和相接标高；不确定项保留待核。只有 PDF 时先按图确认建筑类型和原图中真实的外部区域，首层图模叠图后再扩全楼。
3. **还提供 FBX/OBJ**：交接的是原图矢量、图层分类与图模叠合证据。可复用 `grid.mjs`（墙体轮廓、窗线）与 `furn.mjs`（家具占地与朝向候选）。已有模型保留；按同层实际几何排重补建后走 [统一流程](model-workflow.md)，不生成整套白模覆盖它。
4. **只有 PDF**：编写 `reviewed-white-plan.json`。每层填确认的 `vectors`（相对该文件的位置）、原坐标 `origin`、每点换算米数 `scale`、`level`（`floor`、`slab0`、`ceil`）、实际 `layers`。`reviewed` 可给世界坐标的 `openings`（封合门洞以提板轮廓的线段）、`openingCuts`（确认的净口矩形）、门窗、楼梯、家具、灯位和标签；以 `pdf-white/templates/schema/white.schema.json` 为字段参考。不要把从平面不能确认的标高当施工尺寸。

   ```json
   {"title":"示例","typology":"flat","floors":[{"id":"1F","vectors":"1F-vectors.json","origin":[50,50],"scale":0.01,"level":{"floor":0,"slab0":-0.15,"ceil":2.8},"layers":{"walls":["实际墙图层名"],"windows":["实际窗图层名"],"doors":["实际门图层名"],"furn":["实际家具图层名"]}}]}
   ```

   `reviewed.lights` 逐层填写，以照明／天花图的灯具符号为准。没有灯位图时，只可在建筑平面上明确可定位的功能点安排展示补光，并用 `inferred` 标明。每盏灯要有图号／页码和具体依据、换算后的 `[x,y,z]` 世界坐标（米），以及同一房间在图上的 `room` 轮廓 `[[x,z], ...]`。`channel` 可选 `fill`（环境）、`pool`（局部，默认）或 `wash`（洗墙）。例如：

   ```json
   {"lights":[{"position":[2,2.7,1.8],"room":[[0,0],[4,0],[4,5],[0,5]],"range":3,"intensity":1.2,"source":"plan","evidence":"L-01 一层照明图，客厅 D03"}]}
   ```

   确认灯位不在墙内、楼板孔洞或其他楼层。无资料时省略 `lights`，保留基础环境光；不自动从家具类别生成局部光，也不自动给窗户加暖光。

5. 按图逐洞审核。`layers.doors` 映射实际图层，门弧须转换为门轴、门宽和关闭方向。`openings` 只供楼板封边，`openingCuts` 切出净口，还要在 `doors` 写门扇，在 `headers` 写过梁。窗用 `windows` 或 `glass`，按图处理窗台与上沿，同一位置不要重复生成整高玻璃。确实为非门窗符号时，将排除依据填入 `doorReview`／`windowReview`。门套宽深、窗台、分格和层高没有尺寸依据时显式记录展示假设。以下是 `reviewed` 局部示意，长度为米。门的 `y` 与过梁 `y0` 用世界标高，窗的 `sill`、`top` 相对本层地面。

   ```json
   {"openings":[[1,4.1,1.9,4.1]],"openingCuts":[[1,4,1.9,4.2],[2,0,4,0.2]],"doors":[{"id":"D1","kind":"swing","hinge":[1,4.1],"jamb":[1.9,4.1],"h":2.2,"frameWidth":0.035,"frameDepth":0.09}],"headers":[{"a":[1,4.1],"b":[1.9,4.1],"y0":2.2,"t":0.2}],"windows":[{"a":[2,0.1],"b":[4,0.1],"sill":0.85,"top":2.3,"t":0.2}],"glass":[]}
   ```

6. 依次执行 `node <技能>/pdf-white/scripts/build_white.mjs <reviewed-white-plan.json> <白模目录>`、`node <技能>/pdf-white/scripts/validate_white.mjs <白模目录>/data/white.json` 和 `python <技能>/pdf-white/scripts/overlay_check.py <白模目录>/data/white.json <叠图.png> --cad <矢量.json> --origin <x,y> --cad-scale <米/点> --floor <层>`。在叠图中审查实墙、洞口、家具朝向、尺度和越界，处理低置信的候选；未闭合先修层映射或确认门口，不凭空造板。复杂多段或异形闭合件可在项目供给审核过的矢量构件，不拷贝旧项目的专用参数。

7. 在独立项目写 `source/import.json`。按图逐房填写 `rooms`，内轮廓用于点选，外轮廓须包住整道周墙和门窗。不要把一整个连通的室内地板自动当成一个房间。房间只在多层时填写 `levelId`，可另写 `levels` 指定显示名，标高须与模型一致。模型已在世界米制坐标，不要重复缩放。每层默认读取 `data/<层ID>-plan.png`，按下节生成。可先用 `import_model.mjs --inspect <白模目录>/data/white.json <项目>` 查 `pdf-楼层-部件-序号`，再用 `objects` 逐件分配 `colorKey`，不得覆盖结构类别或楼层。已核灯位自动按房间位置接入。配置示例只示意字段，项目以实测为准。

   ```json
   {"title":"室内设计方案","rooms":[{"id":"living","name":"起居室","polygon":[[0.2,0.2],[5.8,0.2],[5.8,4],[0.2,4]],"cropPolygon":[[-0.05,-0.05],[6.05,-0.05],[6.05,4.25],[-0.05,4.25]],"images":[]}],"objects":{"pdf-1F-furniture-1":{"colorKey":"clay"}}}
   ```

8. 执行下列主流程。`import_model.mjs` 生成主模板所需的 GLB、截面线、分类和项目配置。重新建模时用新暂存目录，保留已审核的配置。导入后继续核对房间、材料说明、效果图关联和主题色。按[统一验收](model-workflow.md)检查。若门窗缺失或平面图未载入，修正后重导，不交付中间结果。

   ```text
   node <技能>/scripts/import_model.mjs <白模目录>/data/white.json <项目> <项目>/source/import.json
   python <技能>/scripts/build_caps.py <项目>
   node <技能>/scripts/stage_viewer.mjs <项目>
   node <技能>/scripts/validate_project.mjs <项目>
   node <技能>/scripts/export_offline.mjs <项目> <交付.html>
   ```

   断网打开文件并验证三维与平面往返、悬停着色、全屋配色、日夜、房间全高门窗、楼层切换和移动端。单层可运行 `node <技能>/scripts/check_viewer.mjs <离线文件URL> <截图目录>`。多层按实际楼层名验证整栋、爆炸、选层、房间和返回。网页署名和模板保持原样。

## 网页用平面图

每层按源图审查最外侧轴线、轴号圆圈和轴标。仅去掉其外侧图框和空白，保留必要的标注和突出轴网的建筑构件；不可拿墙体或家具范围代替。先用真实图层名运行：

```text
python <技能>/scripts/render_plan.py <楼层.pdf> <项目>/data/<楼层>-plan.png --page 1 --axis-layer "实际轴线层" --axis-layer "实际轴号层"
```

轴网分成多个区域、存在突出构件或轴标不是矢量路径时，先审原图，再改用 `--clip 左 上 右 下`（未旋转的 PDF 页坐标，单位为点），记录所用页和边界；没有轴网时记录人工确认的保留范围。输出是有真实 Alpha 的 PNG。若 PDF 本身包含覆盖整页的实体纸色，在制图源中关闭它再导出 PDF。保留图中正常的图元填充。检查图纸四边的轴标完整，然后按 [项目数据](project-data.md) 在网页和离线版中载入。

检查单层轴测和顶视是否在本层完成地面以上 1.5 m 裁切墙、门窗、家具和柜体，整栋、爆炸分层保留全高。逐层用夜景顶视叠合灯位图或建筑平面，检查光斑落在有依据的房间内。首次生成必须验收，后续只改有变化的可追溯数据。构件图层不明、仅一张平面或没有剖面时，按确认范围做，说明尚未验证的内容。
