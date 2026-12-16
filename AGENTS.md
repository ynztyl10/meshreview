# MeshReview · Agent quick start

在含有 `bin/meshreview.mjs` 的目录工作。用户要打开本地三维验收台时，用 Node.js 22+ 执行以下命令。首次安装需要 npm 缓存或网络。

```sh
node bin/meshreview.mjs start --install
```

无模型时返回 `mode=home`，可从首页继续审阅或选择示例。有模型时用 `node bin/meshreview.mjs open --install "model.glb"` 复用首页服务。使用 pnpm 的源码目录可先运行 `pnpm install --frozen-lockfile`，再用 `pnpm start` 前台启动或 `pnpm open "model.glb"` 获取模型链接。用户提供零件清单时再加 `--parts "parts.json"`。检查 JSON 的 `ok`、`name`、`sample` 和 `count`，把真实 `url` 发给用户，有 `session` 时保留它供停止。用户明确指定了文件但路径无效时请说明错误，不能以示例冒充。无需注册 MCP 或全局安装。仅在可信解压目录启用 `--install`。

指定模型时自动按模型和清单内容恢复。未指定模型时，普通工作台可从最近项目继续。需要独立项目时，在 `start` 或 `mcp` 追加 `--project "用户指定的目录"`，下次使用同一模型、清单和目录。不要将 `.meshreview/` 快照提交到版本库。恢复批注后仍需用户确认发送。

接手 ZIP、核对修改或处理安装错误时，读 [Skill](skills/meshreview/SKILL.md)。独立 Skill 包使用同级 `SKILL.md`。原始 ZIP 直接传给 `review` 或 `diff`。标记命中只提供位置，授权按单条 `allowedIds` 和用户要求的交集执行。不要上传模型或替用户确认视觉效果。

如果用户要实时交接且已连接 MeshReview MCP，调用 `open_workbench` 复用本次会话。用户通过「发送给 Agent」主动提交后，用 `list_issues` 和 `get_issue` 读取。回复或回传修订时核对同一条批注及其 `submission`。需要接入时见 [MCP 配置](docs/mcp.md)。请勿擅自修改全局配置。

检查形变时，在「版本对比」选择批注和修订版，再打开「三维热力图」。相机示例可直接试「形变热力图」。开发者用 `npm run test:coverage` 检查核心分支覆盖率。修改查看器或批注行为时按 [浏览器回归](CONTRIBUTING.md) 运行 `npm run check:browser`。
