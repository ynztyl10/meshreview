# MeshReview

[中文](README.md) · [Download the agent Skill](https://github.com/ynztyl10/meshreview/releases/download/v0.2.0-alpha.1/meshreview-0.2.0-alpha.1-skill.zip) · [Release and checksums](https://github.com/ynztyl10/meshreview/releases/tag/v0.2.0-alpha.1) · [MIT](LICENSE)

Ask for a blue lens. Get back a blue lens **and an orange ring**. MeshReview shows both edits from the same angle and flags the ring as outside the scope of the request.

![The revised camera has an unexpected change to the lens ring](docs/compare.png)

MeshReview is a local GLB review tool for people and coding agents. You can point at a seam, attach a photo, and authorize an edit to just one side. The reviewer gets a portable record of the position, camera, assembly state and permitted parts. The alpha interface is in Chinese.

## 3D heatmaps and MCP

Both the Skill ZIP and source ZIP for v0.2.0-alpha.1 include these features. From the extracted directory containing `bin/meshreview.mjs`, run `node bin/meshreview.mjs start --install` and open the returned URL. Choose **版本对比 → 形变热力图** for the camera example, or **三维热力图** after checking your own revision.

![A bulge on the upper right of the locked ring, beside the authorized change to the lens](docs/heatmap.png)

**表面距离** measures each vertex against the other version's nearest triangle on the same part, in assembly space. Switch versions to see the reverse direction at the same angle. Both directions share a scale and an unsigned sampled maximum in model units. Interpolation can miss features between samples. **修改范围** colors whole parts by authorization, including material-only changes. **只看越界** isolates unexpected edits. Unmatched or ambiguous surfaces have no distance value.

For live review, configure a trusted stdio client to run `node /path/to/meshreview/bin/meshreview.mjs mcp`. Call `open_workbench` and use its URL. Save a note and choose **批注 → 发送给 Agent** to share the saved batch, including images. The client may send tool results to a cloud provider. To return revisions, start with `mcp /project/base.glb --parts /project/parts.json --root /project/revisions`. Only relative GLB paths within this directory and changes within one issue's scope are accepted. Replacing a batch clears its replies and revisions. The [MCP guide](docs/mcp.md) includes client JSON and tool arguments.

## Give this to an agent

> From https://github.com/ynztyl10/meshreview download the v0.2.0-alpha.1 Skill ZIP, verify it against SHA256SUMS, unpack it and follow SKILL.md. Start MeshReview locally with my GLB and parts manifest. Use the sample if I supplied no model. Check the reported model and part count and send me the local URL.

An agent with access to your computer and terminal can also use the [repository instructions](AGENTS.md). The portable ZIP includes the runtime. Keep the extracted folder together.

## Run the prerelease yourself

Use Node.js 22+, npm and a browser with WebGL 2.

```sh
git clone --depth 1 --branch v0.2.0-alpha.1 https://github.com/ynztyl10/meshreview.git
cd meshreview
node bin/meshreview.mjs start --install
```

Open the returned `url` and keep the `session` value. The first install needs an npm cache or a network connection. The server listens on `127.0.0.1`. Browser assets are served locally. Use `node bin/meshreview.mjs stop SESSION` with the session value to stop the background process.

1. In **版本对比** (compare), try **只改镜片** (lens only) and **误改了外圈** (also changed the ring). Both demos use copies of the sample.
2. Click a part to take it out and click again to return it. Drag to orbit and press `F` to fit. **全部展开** arranges all parts in a grid.
3. Press `P` and click a surface. Add a note, check only the parts that may change, then save. The surface you clicked can belong to a different part. An empty list means read-only.
4. Use **导出交接** (export) and share the ZIP with the reviewer. Supply the original model and manifest separately. Notes stay in this browser until you export them. To replay an issue, load the same files, then select **批注 → 导入交接**. Back up existing notes before replacing them.
5. Click the issue to restore its view and select **版本对比** to compare the revision against that issue.

### Diagnostics in the current source tree

For an invalid port, the CLI writes `{"ok":false,"code":"INVALID_PORT","error":"Specify an integer port between 0 and 65535."}` to stderr with English diagnostics enabled. Branch on `code` and display `error`. Parameterized errors include `args`. Exit status 2 still indicates an out-of-scope change or a result requiring review.

For `INPUT_READ_FAILED`, `args` contains the input role (`baseModel`, `revisionModel`, `manifest` or `review`), system call and system error code. The diagnostic omits local paths.

When upgrading, omit `--parts` for node-only inspection. A supplied manifest must be a JSON object. UTF-8 BOMs are accepted. Replace manifests containing only `null` by omitting the option.

Set `MESHREVIEW_LANG=en` for CLI and MCP diagnostics. Append `?lang=en` to the workbench URL for English error messages. The default is Chinese. The rest of the interface, help and handoff reports keep their original language.

## Review your own files

```sh
node bin/meshreview.mjs start before.glb --parts parts.json
node bin/meshreview.mjs review before.glb --parts parts.json --review notes.zip
node bin/meshreview.mjs diff before.glb after.glb --parts parts.json --review notes.zip --issue UUID
```

Replace UUID with an issue ID from `review`. For the diff command, exit code 0 means no out-of-scope or uncertain changes were detected. Code 2 flags an unexpected change or uncertain identity. Code 1 indicates an input or runtime error, including a revision that no longer binds to the original manifest. Check the visual result yourself.

A [parts manifest](examples/pocket/parts.json) maps unique IDs to same-named glTF nodes or explicit node indices. Each mesh node needs exactly one owner. Without a manifest you can inspect and annotate mesh nodes in read-only mode.

The alpha accepts static, single-scene GLB 2.0 triangle meshes with embedded PNG or JPEG images. Bake animation, skinning and morph targets first. External resources, sparse accessors, Draco and Meshopt are unsupported. Part movement is for inspection. This tool cannot verify physical assembly, visual quality or the identity of a reviewer.

[Contributing](CONTRIBUTING.md) · [Dependencies](THIRD_PARTY.md) · [Report a problem](https://github.com/ynztyl10/meshreview/issues/new)
