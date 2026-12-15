# 开发与反馈

欢迎用可复现的问题、原创小模型和测试改进 MeshReview。贡献请沿用项目的 [MIT 许可](LICENSE)。请仅提交你有权发布的内容，勿提交客户文件和私人批注。

## 本地验证

```sh
npm ci
npm test
npm run example
npm run bundle
```

`npm test` 使用 Node 自带的测试器，检查零件归属、共享资源、授权、导入导出、HTTP 和命令行。示例文件由生成器重建，提交样例变动前请复查生成器及两份输出。

在源码目录运行 `npm run bundle` 会从同一份 Skill 和运行程序生成独立 Skill ZIP 与源码 ZIP，并写入只含本次两个下载文件的 `dist/SHA256SUMS`。前者仅带启动、检视和交接所需的文件。新增文件后请核对 `tools/bundle.mjs` 的清单。用全新目录验证解压安装，避免混入已有依赖。npm 的 tgz 不含完整源码锁文件，重新打包请用源码 ZIP。

浏览器回归可额外安装 Playwright。开发验证使用 1.56.1，工作台运行时无需 Playwright。

```sh
npm install --no-save --package-lock=false playwright@1.56.1
npx playwright install chromium
npm run check:browser
```

有现成工具时，`PLAYWRIGHT_MODULE` 可设为 Playwright 的模块 URL，`CHROME_PATH` 可设为 Chromium 可执行文件路径。测试在随机本机端口运行，使用独立浏览器上下文，截图放在 `reports/`。GPU 或软件渲染需支持 WebGL 2。

## 变更约定

- 从小型原创失败样例开始。修正选取、分件或坐标时补一个能复现问题的断言。保持相机视角、截图和授权对象可以互相核对。
- 接口位置见 `src/model.mjs`、`src/review.mjs` 和 `src/diff.mjs`。破坏性交接格式变更需升级格式版本，保留读取旧数据或明确提示无法导入。alpha 期间内部函数签名仍会变化。
- 交接范围按单条批注核对。新增导入入口需限制大小、路径和类型。浏览器渲染来自模型及备注的文本时一律使用纯文本。
- 报告问题时请使用合成模型。避免附上真实项目的修改包、私有文件名、凭证或浏览器存储。
- 本地打包用 `npm pack --dry-run` 核对清单。发版前在空目录分别验证源码和实际安装包，复核依赖、许可证、离线运行、文件白名单和网络请求。
