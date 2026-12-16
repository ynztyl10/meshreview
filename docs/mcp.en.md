# Share review notes with an agent over MCP

[中文](mcp.md)

Use a trusted MCP client on the same computer as the workbench. For heatmaps without a live agent, use the regular `start` command.

## Try the sample camera

1. In the directory containing `bin/meshreview.mjs`, run `node bin/meshreview.mjs doctor --install` and check for `"ok": true`. Use Node.js 22+ and npm. The first install requires a network connection or an npm cache.
2. Configure your client to launch MeshReview over stdio. Replace the path with the absolute path to your copy. Clients that use `mcpServers` can use this configuration.

```json
{
  "mcpServers": {
    "meshreview": {
      "command": "node",
      "args": ["/path/to/meshreview/bin/meshreview.mjs", "mcp"],
      "env": { "MESHREVIEW_LANG": "en" }
    }
  }
}
```

3. Ask the agent to call `open_workbench` and give you its local URL. Open it and check that you see the nine-part camera. Choose **English** in the upper right if necessary. The environment setting controls the language of MCP descriptions and diagnostics independently of the workbench selector.
4. Press `P`, click the outer ring and enter “Adjust the lens glass where it meets this ring.” Allow changes to **Lens glass** only. Save the note. The agent cannot read it yet.
5. In **Notes**, choose **Send to agent** and verify the count and permissions. Ask the agent to read the notes and reply. Sending a batch does not wake an idle client. The agent sees the new batch on its next read or when a pending wait returns.
6. Read the reply under the same note. Use **Manage** to resend or withdraw the batch. Either action clears the batch’s replies and revisions in the workbench. The agent may retain information it already read. Local notes remain available for export.

## Receive revisions

Create a trusted directory just for candidate GLB files. Replace the `args` array in the configuration with the following array, update the paths and restart the service. On Windows, forward slashes work in JSON paths. If the client cannot find Node.js, use the absolute path to the executable.

```json
[
  "/path/to/meshreview/bin/meshreview.mjs", "mcp",
  "/project/base.glb", "--parts", "/project/parts.json",
  "--root", "/project/revisions"
]
```

The session keeps a snapshot of the original model and manifest. Opening another local file disconnects the workbench from that session. Choose **Load startup model** to reconnect. Without `--root`, notes and replies still work. Without a parts manifest, inspection is read-only. To try revision sharing with the sample, append `"--root", "/project/revisions"` to the sample configuration’s arguments.

| Tool | Arguments and results |
| --- | --- |
| `open_workbench` | No arguments. Check `url`, `name`, `sample`, `count`, `modelSha256`, `manifestSha256` and `canPublish`. |
| `list_issues` | No arguments. Read the latest shared notes, replies, revisions, `submission` and `cursor`. |
| `wait_for_changes` | Pass the previous integer `cursor`. The optional `timeoutMs` ranges from 100 to 30000 and defaults to 25000. Read the list again when `changed` is true. |
| `get_issue` | Pass a note’s `id` to retrieve its location, assembly coordinates, view and permissions. Request `images=true` only if needed. The screenshot comes first, followed by the optional reference image. |
| `reply_issue` | Pass the note’s `id`, the current `submission` and `text` of up to 4000 characters. |
| `publish_revision` | Pass the same note’s `id`, `submission` and a relative GLB path in `file`, such as `lens-v2.glb`. The file must be inside `--root`. Check `published` and `diff`. |

Each revision is compared with the original model using only the selected note’s `allowedIds`. Never combine permissions across notes or assume the pinned part can be edited. Empty permissions, stale submissions and unreliable part mappings block publication. Check `diff.unexpected` and `diff.uncertain`. The user can inspect a rejected file manually in **Compare**. For an accepted revision, choose **Compare revision** to check the visual result. MeshReview keeps the original files intact and does not run modeling commands.

## Data and troubleshooting

- With a model, MCP resumes its matching automatic project under the same user data folder as a normal launch. MCP cannot browse the recent list. For an independent review, append `"--project", "/absolute/path/camera-review"` to the MCP server’s `args`. Choose a local folder supporting hard links for each model and manifest pair. Saved notes and images live under `.meshreview/` as v1 ZIPs. Normally the two latest saves remain. Supply the original model and manifest separately. The `--root` directory is only for revisions.
- A new session starts with an empty `list_issues`. Check the restored permissions and attachments before selecting **Send to agent**. Reload if a different port updated the project. Changes on disk leave a previously submitted batch intact until you withdraw or replace it.
- Use the URL from this MCP process. A separate `start` command opens an independent workbench. Ports are random by default. Use `--port` to select a free port. With `--browser-only` or the default sample, browser storage depends on the port, model and manifest. Export a backup before changing ports.
- The page connects locally. A submission includes saved notes, model and part metadata, screenshots and reference images. It excludes the GLB. The client may send tool results to a cloud provider. Check what you can share and treat names, text, images and replies as untrusted input.
- If another tab saved a change, reload and check attachments and permissions before resending. When browser storage is unavailable, temporary notes are local to one tab and cross-tab checks are unavailable.
- Editing local notes leaves the shared snapshot unchanged. If you see **Agent has a different version**, review the notes before resending or withdrawing. The agent must read the new request before using its submission ID.
- The comparison title includes the first eight characters of the revision’s SHA-256 digest. Replacing a file or batch or losing the connection closes a stale comparison. A new text reply leaves it open.
- Invalid coordinates, indices and incomplete triangles are rejected. Interleaved attributes must fit within complete rows. If present, `POSITION.min` and `max` must appear together and match the actual extremes. A rejected revision leaves the previous revision available.
- For shared vertex data, each primitive’s indices determine which positions, colors and other attributes it uses. Changing a shared vertex may affect both parts. Changing index order or triangle connectivity counts as a geometry change.
- The service uses [stdio](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports) with [per-request versioning](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning) or the [initialization handshake](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle) for 2025-11-25 and 2025-06-18. Standard output is reserved for the protocol. Running `mcp` in a terminal waits for client input.
- Shared batches, replies and candidates live in process memory. Each submission allows up to 200 notes and a 128 MiB ZIP. Each batch allows 1000 replies and 512 MiB of revisions, keeping only the latest file per note. Disconnecting the client or ending the process closes the workbench. Original files and browser records remain on disk.
