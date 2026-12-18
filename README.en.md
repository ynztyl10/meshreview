# MeshReview

[中文](README.md) · [![npm preview](https://img.shields.io/npm/v/meshreview/alpha?label=npm%20alpha)](https://www.npmjs.com/package/meshreview) [![Checks](https://github.com/ynztyl10/meshreview/actions/workflows/checks.yml/badge.svg?branch=main)](https://github.com/ynztyl10/meshreview/actions/workflows/checks.yml) · [MIT](LICENSE)

**You asked an agent for a blue lens. Why did the ring turn orange too?** MeshReview compares GLB files locally. Pin a note to a surface, choose which parts may change, then check the revision for edits outside that note’s scope.

## Try the nine-part camera

You need Node.js 22+, npm and a desktop browser with WebGL 2. The sample works without an account, a model file or an agent.

```sh
npx meshreview@alpha
```

1. Confirm installation if prompted. Open the local URL printed in the terminal. Select **English** if needed, then **Try the sample camera**.
2. Choose **Compare → Also change the ring**. The sample allows changes to the lens glass only. The material change to `Ring@1` is flagged as out of scope.
3. Close the result and try **Compare → Change lens glass**. This time only the glass changes and the check passes. Both demos use temporary copies.

Press Ctrl+C to stop. With pnpm, run `pnpm dlx meshreview@alpha`.

![The revised camera has an unexpected change to the lens ring](docs/compare.png)

## Open your own model

Choose **Open model** on the home screen. Use a self-contained, single-scene GLB 2.0 file with static triangle meshes and embedded PNG or JPEG images. Bake animation, skinning and morph targets first. Expand sparse accessors, embed external resources and disable Draco and Meshopt compression.

| Files | Available tools |
| --- | --- |
| GLB alone | Inspect, annotate and compare mesh nodes. You can save notes, but they grant no permission to edit the model. |
| GLB and a [parts manifest](examples/pocket/parts.json) | Also detach, lay out and authorize edits to individual parts. Each mesh node must belong to exactly one part. |

MeshReview does not split meshes into parts or repair geometry. [Write a manifest](#write-a-parts-manifest) · [Resume a review](#resume-a-review-across-sessions)

## 3D heatmaps and MCP

Choose **Compare → Deformation heatmap** for the camera example, or **3D heatmap** after checking your own revision.

![A bulge on the upper right of the locked ring, beside the authorized change to the lens](docs/heatmap.png)

**Surface distance** measures each vertex against the other version's nearest triangle on the same part, in assembly space. Switch versions to see the reverse direction at the same angle. Both directions share a scale and an unsigned sampled maximum in model units. Interpolation can miss features between samples. **Edit scope** colors whole parts by authorization, including material-only changes. **Out of scope only** isolates unexpected edits. Unmatched or ambiguous surfaces have no distance value.

For live review, configure a trusted stdio client to run `node /path/to/meshreview/bin/meshreview.mjs mcp`. Call `open_workbench` and use its URL. Save a note and choose **Notes → Send to agent** to share the saved batch, including images. The client may send tool results to a cloud provider. To return revisions, start with `mcp /project/base.glb --parts /project/parts.json --root /project/revisions`. Only relative GLB paths within this directory and changes within one issue's scope are accepted. Replacing a batch clears its replies and revisions. The [MCP guide](docs/mcp.en.md) includes client JSON and tool arguments.

## Installation and agent setup

### Install globally

Run `npm install -g meshreview@alpha` or `pnpm add -g meshreview@alpha`. Start `meshreview` from any directory. In a second terminal, run `meshreview open "camera.glb" --parts "parts.json"` and follow the returned model link. Omit `--parts` if you have no manifest. Run `meshreview doctor` to check the installed version.

### Give this to an agent

> Run `npx meshreview@alpha start` on my computer. If I supplied a GLB, append its path and include `--parts` with the manifest path when available. Check `ok`, `mode` and the model details, send me the returned `url` and keep `session` for shutdown. If I supplied no model, I’ll open the sample from the home screen. Keep my files local.

For a portable Skill, choose the matching `-skill.zip` from [GitHub Releases](https://github.com/ynztyl10/meshreview/releases), verify it against the same release’s `SHA256SUMS`, extract it and follow `SKILL.md`. Older releases may open directly into the viewer. See the [repository instructions](AGENTS.md) and [Skill](skills/meshreview/SKILL.md).

### Run from source

These commands use `main`. To reproduce a release, extract its `-source.zip` and start with the dependency installation step.

```sh
git clone --depth 1 https://github.com/ynztyl10/meshreview.git
cd meshreview
npm ci --ignore-scripts
npm start
```

Open the printed URL. Press Ctrl+C to stop. Foreground and background workbenches listen on `127.0.0.1` only. If the default port 4687 is busy, they choose a free port. Use `--port 0` to request a free port directly. A busy, explicitly selected nonzero port returns `PORT_IN_USE`. Preserve the host and port when forwarding.

For a background session, run `node bin/meshreview.mjs start` and open the returned `url`. Stop it with `node bin/meshreview.mjs stop SESSION`, replacing SESSION with the returned session ID.

### Run from source with pnpm

Use one package manager per installation.

```sh
pnpm install --frozen-lockfile
pnpm start
```

Open the printed loopback URL. Choose **Open model**, **Resume last review** or **Try the sample camera**. No model loads at startup. Stop the foreground service with Ctrl+C.

- **Keep a copy and open** stores the GLB and optional manifest on the computer running MeshReview, up to 256 MiB combined. **Browser only** keeps the model in the browser and notes in the original site storage.
- Run `pnpm open "model.glb" --parts "parts.json"` in a second terminal. Omit `--parts` for node mode. This returns a model link on the most recently started home server for this user or launches one in the background. Follow the link to open the project without disturbing other tabs.
- For background use, run `pnpm meshreview start` and `pnpm meshreview stop`. Use `pnpm meshreview stop SESSION` for a specific instance. The previous `start model.glb` command remains supported. Projects with MeshReview installed as a local dependency can use `pnpm exec meshreview start`.
- Recent projects shows up to ten entries. Removing an entry keeps notes and any local model copy. Reopening the original files restores the association.

## Resume a review across sessions

- Matching uses GLB contents and the normalized manifest. Start with the original files after a move or rename to restore the link. Different contents under the same name stay separate. When starting without a manifest, you can choose a recent matching manifest project or continue in separate node mode. The CLI references original files by path. Keep those files available.
- Automatic projects live under `projects/` in the app data folder. The defaults are `~/Library/Application Support/MeshReview` on macOS, `%LOCALAPPDATA%/MeshReview` on Windows and `$XDG_DATA_HOME/meshreview` or `~/.local/share/meshreview` on Linux. Override the root with `MESHREVIEW_HOME`. Each local `recent.json` holds the source paths.
- Use `--project "./camera-review"` for an independent review outside the recent list. Foreground and MCP sessions support project storage. MCP is bound to its startup model and cannot browse the list.
- In an empty automatic project, you can copy matching notes from the original browser and port. The originals remain intact. For another port, export a ZIP from the original browser first. Import replaces the current review. Use `--browser-only` for legacy behavior. The sample camera uses browser storage.
- The first save binds the folder to the model and manifest contents. Use a trusted local filesystem with hard links. The service normally retains the latest two complete v1 ZIPs under `.meshreview/`. The previous copy may still contain deleted images. Keep this folder out of version control and public sync. Export separate backups for long-term history.
- On conflict, copy draft text before refreshing. Interrupted writes leave temporary files that the reader ignores. If the latest ZIP is corrupt, the service reports an error and leaves it in place. Stop all related sessions, back up the folder, then import the last good ZIP into a new project.
- MCP sharing requires a separate confirmation. Drafts, submissions, replies and proposed revisions stay in the current session.

### Diagnostics

For an invalid port, the CLI writes `{"ok":false,"code":"INVALID_PORT","error":"Specify an integer port between 0 and 65535."}` to stderr with English diagnostics enabled. Branch on `code` and display `error`. Parameterized errors include `args`. Exit status 2 still indicates an out-of-scope change or a result requiring review.

For `INPUT_READ_FAILED`, `args` contains the input role (`baseModel`, `revisionModel`, `manifest` or `review`), system call and system error code. The diagnostic omits local paths.

When upgrading, omit `--parts` for node-only inspection. A supplied manifest must be a JSON object. UTF-8 BOMs are accepted. Replace manifests containing only `null` by omitting the option.

### Language and compatibility

Choose **English** or **中文** in the upper right. Switching languages keeps the current view, unsaved note, reference image and permissions. On startup, the workbench checks the URL (`?lang=en` or `?lang=zh`), your saved choice for this site, the server’s `MESHREVIEW_LANG` and your browser preferences, in that order. It falls back to Simplified Chinese.

Set `MESHREVIEW_LANG=en` in the CLI or MCP process for English help, diagnostics, instructions and tool descriptions. Both default to Chinese. Regional tags such as `en-US` and `zh-CN` work too. Custom labels, notes, replies and protocol fields stay as supplied.

Copied Markdown and the report in **Download ZIP** use the workbench language. Choose **Legacy ZIP** when sharing with v0.2.0-alpha.2 or earlier. Those versions require a Chinese report. English archives end in `-en.zip`. Legacy archives keep the original filename. The current reader accepts both languages. Live agent submissions retain the original format, so changing languages leaves the sent batch intact.

## Practice a handoff with the sample camera

1. In **Compare**, try **Change lens glass** and **Also change the ring**. Both demos use copies of the sample.
2. Click a part to take it out and click again to return it. Drag to orbit and press `F` to fit. **Lay out parts** arranges all parts in a grid.
3. Press `P` and click a surface. Add a note, check only the parts that may change, then save. The surface you clicked can belong to a different part. An empty list means read-only.
4. Use **Export** and share the ZIP with the reviewer. Supply the original model and manifest separately. Sample notes stay in this browser until you export them. To replay an issue, load the same files, then select **Notes → Import ZIP**. Back up existing notes before replacing them.
5. Click the issue to restore its view and select **Compare** to compare the revision against that issue.

## Review your own files from source

```sh
node bin/meshreview.mjs start before.glb --parts parts.json
node bin/meshreview.mjs review before.glb --parts parts.json --review notes.zip
node bin/meshreview.mjs diff before.glb after.glb --parts parts.json --review notes.zip --issue UUID
```

Replace UUID with an issue ID from `review`. For the diff command, exit code 0 means no out-of-scope or uncertain changes were detected. Code 2 flags an unexpected change or uncertain identity. Code 1 indicates an input or runtime error, including a revision that no longer binds to the original manifest. Check the visual result yourself.

## Write a parts manifest

A [parts manifest](examples/pocket/parts.json) maps each part ID to a unique glTF node name. Each part includes the node’s entire subtree. Here is a minimal example for two independent nodes.

```json
{
  "parts": [
    { "id": "Housing", "label": "Housing" },
    { "id": "Dial", "label": "Dial" }
  ]
}
```

You can also set `node` to a zero-based node index. Prefer stable names because indices can change between exports. Part roots must not overlap. Check the final model visually for fit and appearance.

[Contributing](CONTRIBUTING.md) · [Dependencies](THIRD_PARTY.md) · [Report a problem](https://github.com/ynztyl10/meshreview/issues/new)
