# MeshReview

**给 3D 模型标出问题，限定允许修改的零件，再检查交回来的版本。**

[English quick start](README.en.md) · [下载 Agent Skill](https://github.com/ynztyl10/meshreview/releases/download/v0.2.0-alpha.3/meshreview-0.2.0-alpha.3-skill.zip) · [源码与校验值](https://github.com/ynztyl10/meshreview/releases/tag/v0.2.0-alpha.3) · [MIT](LICENSE)

只让 Agent 把镜片调成蓝色，结果它把外圈也改成了橙色。MeshReview 会列出两件的变化，指出哪一件超出了这条批注的授权。

![同视角对比原版和修订版，外圈 Ring@1 的材质变化被标记为超出授权](docs/compare.png)

## 从 npm 安装预览版

需要 Node.js 22+ 和支持 WebGL 2 的浏览器。以下命令适用于 npm 的 `alpha` 标签，首次发布前请使用下方 GitHub 下载包。

```sh
pnpm dlx meshreview@alpha
```

常用时可全局安装，使用 npm 时将第一行换成 `npm install -g meshreview@alpha`。

```sh
pnpm add -g meshreview@alpha
meshreview
```

在浏览器打开终端打印的本机网址。按 Ctrl+C 停止。也可以在另一个终端运行 `meshreview open "camera.glb"`，打开返回的模型链接。已安装的 CLI 可在任意目录使用，无需下载源码。用 `meshreview doctor` 查看安装版本。

## 三维热力图和 MCP

v0.2.0-alpha.3 的 Skill 包和源码包都包含这两项功能。解压后进入含有 `bin/meshreview.mjs` 的目录，运行 `node bin/meshreview.mjs start --install`，打开返回的链接。

点「版本对比 → 形变热力图」。这次只允许动镜片，外圈右上角却多了一处凸起。点「只看越界」可以单独检查外圈。拖动模型、调低色阶上限，切换原版与修订版时视角保持不动。自己的 GLB 在「检查改动」之后点「三维热力图」。

![相机镜片中央和外圈右上角的形变，右侧标明外圈超出授权](docs/heatmap.png)

- **表面距离**按零件 ID 匹配，在原始装配坐标中双向测量顶点到对方最近三角面的距离。当前画面显示所选版本到另一版的距离，峰值取两个方向的较大值。单位沿用模型，数值无正负。三角面内插值可能漏掉小于采样间距的变化，两边都要看。无法配对的表面标为不可比。
- **修改范围**按整件区分授权内、超出授权、待复核。材质或层级变化也会列出，即使测得的表面距离为零。此处仍按单条批注的授权检查。
- **MCP 交接**由客户端通过 stdio 启动独立会话。保存批注后点击「发送给 Agent」，就能在原批注下看到回复、复核通过范围检查的修订版。普通启动不启用这条通道。见 [配置示例与六个工具](docs/mcp.md)。

## 让 Agent 帮你打开预发布版

把下面这段话发给能操作本机文件和终端的 Agent。需要 Node.js 22+、npm 和支持 WebGL 2 的浏览器。

> 请从 https://github.com/ynztyl10/meshreview 获取 v0.2.0-alpha.3 的 Skill 包，核对 SHA256SUMS，解压后按 SKILL.md 在本机启动。打开我附的 GLB，有零件清单就一起载入，没给模型就用示例。核对模型名称和件数，把实际链接发给我。

如果已经有 Skill ZIP，可直接把包发给 Agent。需要长期使用时，将完整的 `meshreview/` 目录交给支持 Skill 的客户端。仓库内也有 [Agent 入口](AGENTS.md) 和 [Skill](skills/meshreview/SKILL.md)。

## 从源码启动

下列命令获取 v0.2.0-alpha.3。源码包和 Skill 包均支持简体中文与英文，打开工作台后可在右上角切换语言。

```sh
git clone --depth 1 --branch v0.2.0-alpha.3 https://github.com/ynztyl10/meshreview.git
cd meshreview
node bin/meshreview.mjs start --install
```

用浏览器打开终端返回的 `url`。这条命令在干净的项目目录中按锁文件安装所需依赖，随后后台启动服务。首次安装需要 npm 缓存或网络。网页资源和模型都在本地加载，无需账号、MCP 或建模软件。

| 操作 | 命令 |
| --- | --- |
| 查看环境 | `node bin/meshreview.mjs doctor` |
| 启动自己的模型 | `node bin/meshreview.mjs start "model.glb" --parts "parts.json"` |
| 停止本次服务 | `node bin/meshreview.mjs stop SESSION`，把 SESSION 换成启动时返回的值 |

服务仅监听 `127.0.0.1`，默认端口 4687 被占用时会另选端口。若需远程转发，请保留原端口和 `127.0.0.1` 主机名。喜欢前台运行时，在源码目录执行 `npm ci --ignore-scripts` 和 `npm start`，按 Ctrl+C 停止。

### 用 pnpm 启动工作台

以下命令适用于包含工作台首页的新源码或解压目录。上方 v0.2.0-alpha.3 下载包仍沿用旧入口。在同一目录选择 npm 或 pnpm 安装依赖即可。

```sh
pnpm install --frozen-lockfile
pnpm start
```

打开终端打印的本机网址。首页提供「打开模型」「继续上次审阅」和「体验相机示例」。工作台启动时不加载模型。按 Ctrl+C 停止前台服务。

- 选择「保留副本并打开」，会将 GLB 和可选清单复制到**运行服务的电脑**，上限合计 256 MiB。下次从最近项目打开即可。选择「仅在浏览器打开」会沿用浏览器存储，模型不会传给服务。
- 在另一个终端执行 `pnpm open "model.glb" --parts "parts.json"`，无清单时省略 `--parts`。命令复用当前用户最近启动的首页服务，返回模型链接。打开链接即可审阅，其他标签页保持原状。没有可用首页服务时会在后台启动一个。
- 需要后台运行时使用 `pnpm meshreview start`，用 `pnpm meshreview stop` 停止当前后台首页服务。多实例时用 `pnpm meshreview stop SESSION`。旧的 `start model.glb` 继续支持。将 MeshReview 作为本地依赖安装的项目可用 `pnpm exec meshreview start`。
- 最近项目展示最近 10 项。移出列表会保留批注和模型副本。原文件通过命令行重新打开时可以恢复批注。示例、独立目录和 MCP 仍支持原有工作流。

### 继续上次审阅

- **识别模型**。按 GLB 和规范化清单的内容匹配。重新指定改名或移动后的文件即可恢复。内容不同的同名文件会分开。未指定清单时，已有的清单项目可从列表选择，继续使用节点模式则单独存储。命令行打开只记录原文件路径，请保留原始文件。
- **存储位置**。自动项目位于应用数据目录下的 `projects/`。macOS 使用 `~/Library/Application Support/MeshReview`，Windows 使用 `%LOCALAPPDATA%/MeshReview`，Linux 使用 `$XDG_DATA_HOME/meshreview` 或 `~/.local/share/meshreview`。可用 `MESHREVIEW_HOME` 指定根目录。`recent.json` 在本机记录模型和清单路径。
- **独立审阅**。需要给同一模型保留独立记录时，追加 `--project "./camera-review"`。该目录不会进入自动项目列表。前台启动和 `mcp` 也支持项目存储，MCP 只能打开启动时指定的模型，无法浏览最近列表。
- **迁移旧记录**。新项目首次检测到同一浏览器、同一端口的匹配批注时，可确认复制，原记录会保留。跨端口时，请先从原端口导出 ZIP，再在项目中导入。导入会替换当前批注。使用 `--browser-only` 可沿用旧版存储。首页的相机示例使用浏览器存储。
- **目录与备份**。首次保存时绑定模型和清单内容。请使用支持硬链接的可信本地目录。服务在 `.meshreview/` 内写入完整的 v1 ZIP，正常保留最新和上一次保存，旧副本可能仍含已删除的图片。请将此目录排除在版本控制和公开同步之外。另行导出需要长期保留的版本。
- **写入冲突和恢复**。遇到冲突先复制草稿文字，再刷新并核对最新内容。中断留下的临时文件会被忽略。若最新 ZIP 损坏，服务会报错并保留文件。请停止所有相关会话，备份整个目录，然后用新项目导入上一份完好的 ZIP。
- **MCP** 只在用户确认发送后共享批注。未保存的草稿、发送状态、回复和候选修订都不会随项目恢复。

### 错误诊断

CLI 输入错误会在标准错误流写入 JSON，例如 `{"ok":false,"code":"INVALID_PORT","error":"端口需要为 0 至 65535 的整数"}`。脚本按 `code` 分支，展示时使用 `error`。带参数的错误还会提供 `args`。退出码 2 仍表示超出授权或需要复核。

读取文件失败时，`INPUT_READ_FAILED` 的 `args` 依次给出文件角色（`baseModel`、`revisionModel`、`manifest` 或 `review`）、系统调用和系统错误码。诊断不包含本机绝对路径。

升级时请注意，未提供清单仍可按节点检视。显式指定的清单必须是 JSON 对象，支持 UTF-8 BOM。之前用 `null` 代表无清单的脚本应省略 `--parts`。

### 切换语言与跨版本交接

工作台右上角可切换「中文」和「English」，无需重新载入模型。切换时保留视角、草稿、参考图和授权勾选。启动时依次读取网址参数（`?lang=en` 或 `?lang=zh`）、当前站点保存的选择、服务进程的 `MESHREVIEW_LANG` 和浏览器偏好。均未匹配时使用简体中文。

CLI 和 MCP 默认使用中文。给启动进程设置 `MESHREVIEW_LANG=en` 可切换命令帮助、诊断、MCP 说明和工具描述。也可使用 `en-US`、`zh-CN` 等语言标签。零件名、批注、回复和协议字段保留原文。

复制的 Markdown 和普通 ZIP 中的修改单跟随工作台语言。与 v0.2.0-alpha.2 或更早版本交接时，在英文界面选择 **Legacy ZIP**，旧版只接受中文修改单。英文包以 `-en.zip` 结尾，兼容包沿用原文件名。新版可导入两种语言的交接包。实时发送给 Agent 时沿用原有格式，切换语言不会改变已发送的批次。

## 先试一台九件相机

在「版本对比」底部点「只改镜片」和「误改了外圈」，可以直接体验两种结果。两次对比使用独立的临时副本。

![九个零件展开排列，单独选中镜片](docs/parts.png)

1. 点一下镜片拆出，再点一次装回。拖动旋转，右键平移，滚轮缩放，按 `F` 适合画面。点击「全部展开」查看各个零件，收起时恢复原来的拆件状态。
2. 按 `P` 后点镜片旁的浅色外圈，填写“只调整镜片的颜色”。看看命中的位置，**只勾选镜片**。保存后转到背面，再点批注卡回到原来的位置。
3. 「导出交接包」会提供截图、可选参考图、Markdown、JSON 和文件摘要。手动把 ZIP、原始 GLB 和原清单交给协作者。复制按钮只写入剪贴板，工作台不会自动通知 Agent。
4. 协作者载入同一模型和清单，选择「批注 → 导入交接包」。导入会替换当前记录，请先备份。拿到修订版后点击原批注恢复视角，再用「版本对比」选择这条批注和修订文件。

## 使用自己的模型

首页可选择 GLB 和零件清单。命令行也支持旧版的带模型启动方式。

```sh
npm start -- ./examples/pocket/pocket.glb --parts ./examples/pocket/parts.json
```

支持单场景、自包含的静态 GLB 2.0 三角网格和内嵌的 PNG、JPEG。请先烘焙动画、骨骼与形态键，展开稀疏访问器，关闭 Draco、Meshopt 压缩和外部资源。暂不自动分件或修复几何。

| 输入 | 操作 |
| --- | --- |
| 只有 GLB | 按网格节点选中、标记和比较。批注为只读，无法据此推定真实零件边界。 |
| GLB 和零件清单 | 按实例拆回、平铺、授权或锁定。每个网格节点需归属到唯一零件。 |

简单的 `parts.json` 可以只列节点名。以下例子适用于有两个独立节点的模型。

```json
{
  "parts": [
    { "id": "Housing", "label": "外壳" },
    { "id": "Dial", "label": "旋钮" }
  ]
}
```

`id` 默认匹配 glTF 中唯一、同名的节点，整个子树归该件。也可以用 `node` 指定从 0 开始的节点索引。索引不能保证跨版本身份，尽量使用长期稳定的唯一名称。清单根节点不得重叠，不允许漏件。分步骤写法见 [相机清单](examples/pocket/parts.json)。相机由 [程序](examples/pocket/generate.mjs) 生成，`npm run example` 可重新生成。

## 记录与版本检查

使用浏览器存储时，批注按模型内容和规范化清单的 SHA-256 保存在当前站点的 IndexedDB 中。只改文件名或文件时间可找回记录。换浏览器、端口或电脑前请导出 ZIP。多个标签页写同一模型时，旧页面会拒绝覆盖较新的记录。清除站点数据会删除浏览器中的批注，磁盘项目不受影响。

- `review.json` 的 `schemaVersion` 为 1。`id` 是稳定 UUID，界面序号仅用于展示。`hit` 记录节点、网格图元、三角面、局部坐标和排除拆件位移后的装配坐标。整件批注用 `selectedId`。坐标沿用导入的 glTF 坐标系，数值未转换单位。`view` 保存正交相机、背景、展开状态及单件位移。全展开根据窗口重排。
- 每一条的 `allowedIds` 单独生效，空数组表示只读。命中和截图只能帮助定位。模型、清单、绑定关系不符时无法直接回放。拓扑变化后，旧面号只针对原模。
- ZIP 使用无压缩存储。请保留原始包。`checksums.json` 校验每份文本和图像的内容，无法证明发送者身份。上限为 200 条、整包 128 MiB、单张 PNG 16 MiB。当前为整包导出，请在接近容量前备份。模型不在包内，截图、备注和参考图可能包含敏感信息，请自行核对后再分享。
- 比较包含几何属性、索引、材质、纹理、变换和层级。重新导出造成的数值或层级变化也可能被报告。检查不能判断审美质量、实际装配碰撞、设计意图或贴花宿主是否正确。快速拆出使用检视位移。

命令行默认锁定所有对象。多条批注必须通过 `--issue` 选择单条 UUID。下例用同一模型验证安装。

```sh
node bin/meshreview.mjs diff examples/pocket/pocket.glb examples/pocket/pocket.glb --parts examples/pocket/parts.json
```

以下命令直接读取交接 ZIP，无需手动解压。用第一条命令返回的单条批注 ID 替换 UUID。也可以将 ZIP 换成 review.json，此时无法校验图片。

```sh
node bin/meshreview.mjs review before.glb --parts parts.json --review notes.zip
node bin/meshreview.mjs diff before.glb after.glb --parts parts.json --review notes.zip --issue UUID
```

`diff` 退出码 `0` 表示未发现越界或身份疑点，`2` 表示有越界或需要复核，`1` 表示输入或运行错误。若新增、删除或重命名节点使原清单无法绑定，程序会报错退出 1，请先核对清单和版本。通过范围检查仍需看图验收。

## 验证与参与

- 已在 Node.js 22、24 中运行测试。桌面无头 Chromium 已验证相机示例、节点模式、七个视角、拆回、空间批注、跨刷新回放、ZIP 往返、热力图像素与拾取、跨标签页授权、修订替换与撤回。另做了 390 × 844 窄屏模拟。
- 待验证手机真机、更多导出器与大模型、跨机器交接及外部用户首次使用。当前仅监听 127.0.0.1。此版仅通过 GitHub 分发，未发布 npm。
- [测试与贡献](CONTRIBUTING.md) · [依赖说明](THIRD_PARTY.md) · [问题反馈模板](.github/ISSUE_TEMPLATE/bug_report.md)
