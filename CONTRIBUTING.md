# 开发与反馈

欢迎用可复现的问题、原创小模型和测试改进 MeshReview。贡献请沿用项目的 [MIT 许可](LICENSE)。请仅提交你有权发布的内容，勿提交客户文件和私人批注。

## 模块与错误约定

- 在 `src/` 实现模型、批注和比对规则。CLI、MCP 和工作台都调用 `inspectRevision`，传入本次允许修改的零件 ID。原文件的摘要只绑定原文件，修订版继续沿用同一份零件映射。
- `web/workbench.mjs` 管理当前模型、选择、草稿与 Agent 会话。打开模型时先锁定工作台，再读文件。保存时等存储成功后再更新界面与 Agent。参考图解码结果只属于发起操作的草稿。
- `web/documents.mjs` 读写批注与图片，保留按模型和清单区分的临时记录。版本号为 `null` 时，首次写入也要检查其他标签页的修改。只有临时记录使用 `undefined`。
- `web/transport.mjs` 负责启动资源和 Agent 请求，`web/compare.mjs` 负责版本对比，`web/dialog.mjs` 管理弹窗和清理回调。创建监听器或独立查看器后，用 `onDialogClose` 注册清理函数。
- 业务异常使用 `throw failure('MANIFEST_EMPTY', part.id)`。先在 `src/error-schema.mjs` 登记错误码和参数类型，再在 `src/en.mjs` 和 `src/zh.mjs` 填写对应文案。参数只接受有限数值或字符串，字符串上限为 256 个 UTF-16 码元。避免包含令牌、绝对路径或原始文件内容。
- CLI 和 MCP 通过 `diagnostic` 输出错误，网页用 `describe` 展示。测试用 `assert.rejects(operation, { code: 'MANIFEST_EMPTY' })` 断言业务行为。文案和参数单独验证。JSON-RPC 协议错误仍使用数字码。

## 中英文文案

- `src/locale.mjs` 处理语言选择、具名占位符和英文单复数。工作台与命令行分别在 `web/messages.mjs`、`bin/messages.mjs` 成对维护文案。静态元素使用 `data-i18n`，动态内容用 `t` 和文本节点。用户输入、文件名、零件 ID 和协议字段不能用作翻译键。
- `src/report.mjs` 中的中英文 v1 模板属于文件格式。调整措辞或布局时应新增渲染器，登记到 `formats`，再选择对应的 `writers`。保留旧模板与 `test/fixtures/` 中的原始 ZIP 样本。导入时只接受与已验证批注完全匹配的报告。
- `zipSha256` 标识原始 ZIP，`contentSha256` 仅用于工作台和本机服务核对批注及附件。修改报告语言不会影响回复可见性。每次发送仍产生新的 `submission`，旧批次的回复和修订不能复用。
- 运行 `node --test test/locale.test.mjs test/errors.test.mjs test/archive.test.mjs test/history.test.mjs` 检查词条、诊断、协议和交接兼容性。浏览器回归还覆盖切换语言、草稿、参考图、授权、发送状态和两种导出方式。

## 开发工具

开发工具单独安装，CI 使用 Node.js 24 执行以下检查。

```sh
npm ci --prefix tools --ignore-scripts
npm run check
```

ESLint 扫描运行代码、工具、示例和测试，按导入来源检查可静态解析的错误码和参数。动态值在运行时校验。错误协议、语言表和诊断适配器使用严格类型检查。核心模型、对比、交接和 MCP 等模块通过 `tools/tsconfig.core.json` 做增量检查，仍允许隐式 `any`。Prettier 检查本次新增模块和配置，范围在 `tools/package.json` 中维护。可运行 `npm --prefix tools run format -- --write` 格式化这些文件。

## 本地验证

```sh
npm ci --ignore-scripts
npm run test:coverage
npm run example
npm run bundle
```

`npm test` 使用 Node 自带的测试器，检查零件归属、共享资源、授权、导入导出、HTTP、命令行、MCP stdio 会话和双向距离。热力图测试包含与逐三角面穷举结果的对照。示例文件由生成器重建，提交样例变动前请复查生成器及两份输出。

`test/fixtures` 保存两个历史标签导出的原始 ZIP，以 Base64 编码。样本来自 `v0.1.0-alpha.3` 和 `v0.2.0-alpha.1` 的相机示例，包含可编辑和只读批注、截图及参考图。新增版本时保留旧样本，避免用当前导出器覆盖历史数据。

在源码目录运行 `npm run bundle` 会从同一份 Skill 和运行程序生成独立 Skill ZIP 与源码 ZIP，并写入只含本次两个下载文件的 `dist/SHA256SUMS`。前者仅带启动、检视和交接所需的文件。运行文件逐个列在根 `package.json` 的 `files` 中。仅供源码包与 Skill 使用的文件由 `tools/bundle.mjs` 补充。用全新目录验证解压安装，避免混入已有依赖。npm 的 tgz 不含完整源码锁文件，重新打包请用源码 ZIP。

CI 在 Node.js 22 和 24 上运行 `npm run test:coverage`。它运行与 `npm test` 相同的测试，对 `src/diff.mjs`、`src/heatmap.mjs`、`bin/bridge.mjs`、`bin/mcp.mjs`、`bin/project-store.mjs`、`bin/workspace.mjs`、`bin/catalog.mjs`、`web/documents.mjs` 和 `web/workbench.mjs` 逐文件检查分支覆盖率。任一文件低于 90% 或缺少记录时检查失败。此报告只统计由 Node 加载的模块，页面交互与 Worker 的行为通过独立的 Chromium 作业验证。

浏览器测试的依赖单独锁定在 `test/package-lock.json`，无需给本机工作台或 Skill 安装 Playwright。已安装系统浏览器时可跳过下载并指定 `CHROME_PATH`。

```sh
npm ci --prefix test --ignore-scripts
node test/node_modules/playwright/cli.js install --only-shell chromium
npm run check:browser
```

有现成工具时，`PLAYWRIGHT_MODULE` 可设为 Playwright 的模块 URL，`CHROME_PATH` 可设为 Chromium 可执行文件路径。测试在随机本机端口运行，使用独立浏览器上下文，截图放在 `reports/`。GPU 或软件渲染需支持 WebGL 2。

浏览器用例检查热力图升温区域、调节色阶后的像素变化、旋转后切换版本的投影位置、过滤后的实际可见性与点选。MCP 会话覆盖两个标签页的授权冲突、同名修订替换、断线编辑和撤回。所有输入来自内置相机和临时目录。

提交修复时请写明旧版复现方式、对应的回归用例和仍未验证的场景。评审时优先核对授权边界、修订身份与实际渲染结果。自动化测试记录与独立代码评审意见分开记录。

## 变更约定

- 从小型原创失败样例开始。修正选取、分件或坐标时补一个能复现问题的断言。保持相机视角、截图和授权对象可以互相核对。
- 接口位置见 `src/model.mjs`、`src/review.mjs` 和 `src/diff.mjs`。破坏性交接格式变更需升级格式版本，保留读取旧数据或明确提示无法导入。alpha 期间内部函数签名仍会变化。
- 交接范围按单条批注核对。新增导入入口需限制大小、路径和类型。浏览器渲染来自模型及备注的文本时一律使用纯文本。
- 报告问题时请使用合成模型。避免附上真实项目的修改包、私有文件名、凭证或浏览器存储。
- 本地打包用 `npm pack --dry-run` 核对清单。发版前在空目录分别验证源码和实际安装包，复核依赖、许可证、离线运行、文件白名单和网络请求。

## npm 与 GitHub 同步发布

npm 和 pnpm 使用同一个 `meshreview` 包。发布目录由根 `package.json` 的 `files` 指定。开发工具、测试、截图和 Skill 单独随 GitHub 下载包分发。更新版本时同步根锁文件。预览版使用 `x.y.z-alpha.N` 和 `publishConfig.tag=alpha`，稳定版使用 `x.y.z` 和 `latest`。

在 Linux 上使用 Node.js 24、npm 11.5.1+ 和 pnpm 11.25.0。先按上文安装浏览器测试依赖和 Chromium，再运行 `npm run check:package`。检查会比对实际打包清单，在 Git 工作区还会检查文件是否已跟踪。它在临时目录测试 npm 和 pnpm 全局安装、`pnpm dlx` 与端口复用，使用安装后的工作台加载示例和指定模型、导入旧 ZIP、编辑并恢复批注，最后输出 SHA-512。日常检查不执行发布预演。

### 发布清单

1. 确认版本在 npm 上未发布，且合入 `main` 的提交已通过 Checks。使用该提交的干净目录运行 `npm ci --ignore-scripts` 和 `npm run bundle`，在 `dist/` 执行 `sha256sum --check SHA256SUMS`。
2. 从同一提交创建 GitHub Release 草稿。标签使用 `v` 加根包版本，预览版勾选 Pre-release，稳定版取消勾选。附上 `dist/` 中同版本的 `-skill.zip`、`-source.zip` 和 `SHA256SUMS`。GitHub 自动生成的源码包不能替代这些附件。
3. 发布 Release 后查看 Publish npm package。工作流会重跑检查，核对标签保护、提交是否在 `main` 历史中、版本、渠道和已验证安装包的 SHA-512，再预演并发布同一个文件。普通推送、PR 和草稿不会发布。若工作流失败，先核实 npm 是否已有该版本，避免重复发布。
4. 预览版用 `npm view meshreview@alpha version dist.integrity` 对照安装测试输出，运行 `pnpm dlx meshreview@alpha doctor`，再按 README 从空目录体验相机示例。稳定版将 `alpha` 换成 `latest`。

仓库使用 npm [Trusted Publisher](https://docs.npmjs.com/trusted-publishers/)，绑定 `ynztyl10/meshreview` 的 `publish.yml` 与 `npm` 环境。仅发布任务拥有 OIDC 权限。请保留 `v*` 标签保护和环境的标签限制。仓库变量 `NPM_PUBLISH_ENABLED=true` 控制自动发布，无需长期 npm Token。
