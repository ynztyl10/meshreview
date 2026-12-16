# 用 MCP 把批注交给 Agent

从 v0.2.0-alpha.1 起，源码包和独立 Skill 包均支持 MCP。工作台和 MCP 客户端在同一台电脑上运行。只想看三维热力图时，使用普通的 `start` 就够了。

[English guide](mcp.en.md)

当前源码默认使用中文工具描述和诊断。要切换到英文，可在下例 `meshreview` 的 `command` 同级添加 `"env": {"MESHREVIEW_LANG": "en"}` 并重启服务。工作台也可单独切换语言。工具名、参数、批注原文、授权和已发送的批次不变。

## 用相机跑通一次

1. 在含 `bin/meshreview.mjs` 的目录运行 `node bin/meshreview.mjs doctor --install`，确认 `ok` 为 true。需要 Node.js 22+ 和 npm。首次安装需要网络或 npm 缓存。
2. 在支持 stdio 的 MCP 客户端中配置一个服务。命令是 `node`，参数是入口文件的绝对路径和 `mcp`。下例适用于使用 `mcpServers` 的客户端，将 `/path/to/meshreview` 换成实际目录。客户端负责启动进程和保持标准输入连接。

```json
{
  "mcpServers": {
    "meshreview": {
      "command": "node",
      "args": ["/path/to/meshreview/bin/meshreview.mjs", "mcp"]
    }
  }
}
```

3. 对 Agent 说「用 MeshReview 的 open_workbench 打开示例，发我链接。等我发送批注后，读出允许改的零件并在工作台回复。」打开它返回的 `127.0.0.1` 链接，确认九件相机。
4. 按 P，点击外圈，填写「这里相接的镜片需要调整」，只勾选镜片，保存。此时 Agent 还读不到新批注。在「批注」中点击「发送给 Agent」并核对条数和授权。Agent 在下次读取或等待返回时看到这批内容。工具不会自行唤醒空闲客户端。
5. 回复显示在同一条批注下。可用「管理发送」重新发送或撤回。操作会清掉工作台内本批回复和修订，无法收回 Agent 已经读走的内容。浏览器里保存的批注仍可导出。

## 让 Agent 交回修订版

先建一个只放候选 GLB 的可信目录，把下面的参数替换进客户端配置并重新启动该服务。模型、清单和目录都使用绝对路径。Windows 的 JSON 路径可用正斜杠。客户端如果找不到 `node`，将命令换成系统中 Node 可执行文件的绝对路径。

```json
[
  "/path/to/meshreview/bin/meshreview.mjs", "mcp",
  "/project/base.glb", "--parts", "/project/parts.json",
  "--root", "/project/revisions"
]
```

启动时固定原始模型与清单的内容。打开其他本地文件时，浏览器会停用该连接，选择「载入启动模型」可恢复。省略 `--root` 仍可接收批注和回复。没有清单时只允许节点检视。也可以在相机配置末尾加 `"--root", "/project/revisions"` 来测试回传。

| 工具 | 输入和用法 |
| --- | --- |
| `open_workbench` | 无参数。核对 `url`、`name`、`sample`、`count`、`modelSha256`、`manifestSha256` 和 `canPublish` |
| `list_issues` | 无参数。获取用户最近一次提交的批注、回复、修订以及 `submission` 和 `cursor` |
| `wait_for_changes` | 上次返回的整数 `cursor`。可选 `timeoutMs` 为 100 至 30000，默认 25000。收到 `changed=true` 后重新读取列表 |
| `get_issue` | 传批注 `id`，获取定位、装配坐标、原镜头和授权。确需图片时加 `images=true`，图片按截图、可选参考图排序 |
| `reply_issue` | 传 `id`、本批 `submission`、`text`。只添加文字回复，每条上限 4000 字 |
| `publish_revision` | 传同一条的 `id`、`submission`、`file`，例如 `lens-v2.glb`。只读入 `--root` 内的相对 GLB 路径。检查 `published` 和 `diff` |

每条修订都以启动时的原模为基准，只按这条批注的 `allowedIds` 检查范围。不要合并多个白名单或把命中的邻件当作授权。空列表、旧批次和不可靠的绑定不能提交。范围不符时检查 `diff.unexpected` 和 `diff.uncertain`。修订未通过时，用户仍可在普通「版本对比」中手动打开文件查看差异。通过后由用户点「对比修订版」复核，原模型和文件均保持不变。工作台不执行建模命令。

## 数据边界与故障排查

- 同一浏览器的另一个标签页保存了批注时，旧标签页会在发送前检查本地版本。遇到冲突请先刷新，重新核对授权和附件。浏览器存储不可用时，临时批注只保留在当前页面，无法跨标签页核对。
- 对比窗口标题带有修订 GLB 的 SHA-256 前八位。检测到新文件替换、批次变更或连接中断后，工作台会停止展示旧对比。新文字回复不会中断检视。文件名相同也会按摘要区分。
- 含有非有限坐标、越界索引或残缺三角面的修订会被拒绝。交错顶点属性需要完整的数据行，属性不能跨行。提供顶点边界时，`POSITION.min` 和 `max` 必须成对出现，并与整组坐标的实际极值一致。检查失败会保留上一版修订及其下载地址。
- 多个零件共用顶点数据时，按各图元的索引核对实际用到的坐标、颜色等属性。改动两个零件共同引用的顶点会同时计入两件。索引顺序和三角形连接关系的变化也会计入几何变更。

- 指定模型后，MCP 会自动复用相同模型和清单的本地项目。与普通启动共用同一个用户数据目录时，无需填写项目路径。MCP 无法浏览最近列表。需要独立审阅时，在 `mcp` 的 `args` 中追加 `"--project", "/absolute/path/camera-review"`。使用支持硬链接的本地目录，每个项目对应一个模型和一份清单。服务把已保存的批注和图片写入该目录下的 `.meshreview/`，通常保留两份 ZIP。原文件仍须单独提供。`--root` 只指定修订版来源。
- 新会话的 `list_issues` 始终从空列表开始。恢复后重新核对授权和图片，再点击「发送给 Agent」。其他端口更新过项目时需要刷新。已发送的批次仍需主动撤回或重新发送。不要把本地项目目录作为自动交接渠道。
- `start` 与 `mcp` 各自运行独立工作台。用客户端调用 `open_workbench` 得到本次链接。默认随机端口，也可用 `--port` 指定空闲端口。使用 `--browser-only` 或默认示例时，浏览器批注按端口、模型与清单区分，换端口前请导出备份。
- MCP 使用 [stdio](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports)。支持 [逐请求版本声明](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning) 以及 [初始化握手](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle)（2025-11-25、2025-06-18）。标准输出仅用于协议，直接在终端运行 `mcp` 会等待客户端请求。
- 网页只连本机。发送内容含全部已保存批注、模型和零件元数据、截图及参考图，不含 GLB。连接的客户端可能把工具返回值交给云端模型。只给信任的客户端开通，并核对可共享的内容。模型名、批注文字、图片及回复均按外部数据处理。
- 会话仅在进程内保存已送批次、回复和候选文件。一次提交最多 200 条、ZIP 不超过 128 MiB。每批至多 1000 条回复，修订 GLB 共 512 MiB，每条只保留最新一版。断开客户端、关闭进程会结束工作台。原始文件和浏览器中的本地记录不会被这个操作删除。
- 修改本地批注不会自动更新 Agent 所见的快照。工作台提示「Agent 持有其他版本」时，先核对内容，再重新发送或撤回。Agent 应重新读取最新批次，不可拿新批次编号补交按旧指令制作的版本。
