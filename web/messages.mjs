/** @satisfies {Record<string, import('../src/locale.mjs').Message>} */
export const messages = {
  title: {
    zh: 'MeshReview · 三维模型审阅',
    en: 'MeshReview · 3D Model Review'
  },
  language: {
    zh: '界面语言',
    en: 'Language'
  },
  opening: {
    zh: '正在载入',
    en: 'Loading…'
  },
  sample: {
    zh: '示例',
    en: 'Sample'
  },
  homeTitle: { zh: '三维模型审阅', en: '3D model review' },
  homeInfo: {
    zh: '打开 GLB 模型，标注细节，或继续上次的审阅。',
    en: 'Open a GLB to pin notes, inspect parts or continue a review.'
  },
  home: { zh: '工作台首页', en: 'Workbench home' },
  resumeLast: { zh: '继续上次审阅', en: 'Resume last review' },
  keepLocal: { zh: '保留副本并打开', en: 'Keep a copy and open' },
  browserOnly: { zh: '仅在浏览器打开', en: 'Browser only' },
  copyInfo: {
    zh: '选择「保留副本并打开」会把模型和可选的零件清单复制到运行工作台的电脑，以便下次直接打开。仅在浏览器打开时，批注按端口保存在浏览器中。',
    en: 'Keep a copy to save the model and optional manifest on the computer running MeshReview for future sessions. Browser only keeps notes in this browser on this port.'
  },
  localCopyHelp: {
    zh: '从最近项目可继续审阅。移出列表会保留模型副本、批注和图片。仅在浏览器中打开的文件需要重新选择。',
    en: 'Resume from Recent projects. Removing an entry keeps any model copy, notes and images. Select browser-only files again after reloading.'
  },
  openModel: {
    zh: '打开模型',
    en: 'Open model'
  },
  compare: {
    zh: '版本对比',
    en: 'Compare'
  },
  export: {
    zh: '导出交接包',
    en: 'Export'
  },
  stage: {
    zh: '模型检视区',
    en: 'Model viewer'
  },
  views: {
    zh: '标准视角',
    en: 'Standard views'
  },
  iso: {
    zh: '等轴测视图',
    en: 'Isometric view'
  },
  front: {
    zh: '正',
    en: 'Front'
  },
  back: {
    zh: '背',
    en: 'Back'
  },
  left: {
    zh: '左',
    en: 'Left'
  },
  right: {
    zh: '右',
    en: 'Right'
  },
  top: {
    zh: '顶',
    en: 'Top'
  },
  bottom: {
    zh: '底',
    en: 'Bottom'
  },
  background: {
    zh: '背景',
    en: 'Background'
  },
  soft: {
    zh: '柔灰',
    en: 'Soft gray'
  },
  gray: {
    zh: '中灰',
    en: 'Gray'
  },
  dark: {
    zh: '深色',
    en: 'Dark'
  },
  light: {
    zh: '浅色',
    en: 'Light'
  },
  fit: {
    zh: '适合画面',
    en: 'Fit to view'
  },
  reset: {
    zh: '还原模型和视角',
    en: 'Reset model and view'
  },
  canvas: {
    zh: '三维模型，拖动旋转，滚轮缩放',
    en: '3D model. Drag to orbit and scroll to zoom.'
  },
  preparing: {
    zh: '正在准备模型…',
    en: 'Preparing model…'
  },
  inspect: {
    zh: '检视',
    en: 'Inspect'
  },
  pin: {
    zh: '标记',
    en: 'Pin'
  },
  pinHint: {
    zh: '点击模型表面添加批注',
    en: 'Click a surface to add a pin'
  },
  normalHint: {
    zh: '拖动旋转 · 滚轮缩放 · 点选零件拆出或装回',
    en: 'Drag to orbit · Scroll to zoom · Click a part to detach or return it'
  },
  spread: {
    zh: '全部展开',
    en: 'Lay out parts'
  },
  parts: {
    zh: '零件',
    en: 'Parts'
  },
  nodes: {
    zh: '节点',
    en: 'Nodes'
  },
  notes: {
    zh: '批注',
    en: 'Notes'
  },
  assembled: {
    zh: '完整装配',
    en: 'Assembled'
  },
  putBack: {
    zh: '全部归位',
    en: 'Reassemble'
  },
  search: {
    zh: '查找零件',
    en: 'Find a part'
  },
  searchNode: {
    zh: '查找节点',
    en: 'Find a node'
  },
  partTip: {
    zh: '点选零件拆出，再点一次装回',
    en: 'Click a part to detach it. Click again to put it back.'
  },
  whole: {
    zh: '批注此件',
    en: 'Add note'
  },
  send: {
    zh: '发送给 Agent',
    en: 'Send to agent'
  },
  import: {
    zh: '导入交接包',
    en: 'Import ZIP'
  },
  addPin: {
    zh: '新增标记',
    en: 'Add pin'
  },
  newNote: {
    zh: '新批注',
    en: 'New note'
  },
  instructions: {
    zh: '修改说明',
    en: 'Requested changes'
  },
  prompt: {
    zh: '这里需要怎么改？',
    en: 'What should change here?'
  },
  reference: {
    zh: '参考图',
    en: 'Reference image'
  },
  attach: {
    zh: '添加参考图',
    en: 'Add reference image'
  },
  remove: {
    zh: '移除',
    en: 'Remove'
  },
  editable: {
    zh: '允许修改的零件',
    en: 'Editable parts'
  },
  permissionsHint: {
    zh: '只能修改勾选的零件。若不勾选，整份批注为只读。',
    en: 'Only checked parts may be edited. Leave all unchecked for a read-only note.'
  },
  cancel: {
    zh: '取消',
    en: 'Cancel'
  },
  save: {
    zh: '保存批注',
    en: 'Save note'
  },
  local: {
    zh: '本机工作台',
    en: 'Local workspace'
  },
  tryCamera: { zh: '体验相机示例', en: 'Try the sample camera' },
  recent: { zh: '最近项目', en: 'Recent projects' },
  recentHint: {
    zh: '选择项目继续审阅。移出列表会保留批注和模型副本。',
    en: 'Select a project to resume. Removing an entry keeps the notes and any local copies.'
  },
  forget: { zh: '移出列表', en: 'Remove from list' },
  noRecent: { zh: '暂无最近项目', en: 'No recent projects' },
  continueModel: { zh: '继续查看当前模型', en: 'Continue with current model' },
  legacyTitle: { zh: '找到此浏览器中的批注', en: 'Found notes in this browser' },
  legacyInfo: {
    zh: '将已有的 {count} 条批注和图片复制到本地项目？原浏览器记录会保留。',
    en: [
      'Copy {count} existing note and its images to the local project? The browser copy will remain.',
      'Copy {count} existing notes and their images to the local project? The browser copy will remain.'
    ]
  },
  copyNotes: { zh: '复制到项目', en: 'Copy to project' },
  autoStorage: { zh: '批注自动保存到本机', en: 'Notes are saved on this computer' },
  project: { zh: '本地项目', en: 'Local project' },
  projectStorage: { zh: '批注保存在项目目录', en: 'Notes are saved in the project folder' },
  projectSaved: { zh: '已保存到本地项目', en: 'Note saved to the local project' },
  helpProject: {
    zh: '批注和图片保存在项目目录。用相同模型、清单和项目目录重新启动即可恢复。打开其他本地文件时使用浏览器存储。发送给 Agent 需要单独确认。',
    en: 'Notes and images are stored in the project folder. Restart with the same model, manifest and folder to resume. Files opened in the browser use browser storage. Sending to an agent requires separate confirmation.'
  },
  persistent: {
    zh: '批注保存在此浏览器',
    en: 'Notes are saved in this browser'
  },
  help: {
    zh: '使用帮助',
    en: 'Help'
  },
  close: {
    zh: '关闭',
    en: 'Close'
  },
  failed: {
    zh: '操作未完成',
    en: 'Action failed'
  },
  ok: {
    zh: '知道了',
    en: 'OK'
  },
  loading: {
    zh: '正在读取模型…',
    en: 'Loading model…'
  },
  chooseOther: {
    zh: '请另选一个静态 GLB 文件',
    en: 'Choose another static GLB file'
  },
  draftHint: {
    zh: '调整视角后保存当前画面',
    en: 'Adjust the view before saving the screenshot'
  },
  markHint: {
    zh: '点击模型表面定位问题',
    en: 'Click a surface to place a pin'
  },
  layoutHint: {
    zh: '点选零件查看编号 · 收起后回到原位',
    en: 'Select a part to see its ID · Restore the layout to return'
  },
  nodeHint: {
    zh: '当前按网格节点检视 · 载入零件清单可逐件拆装',
    en: 'Viewing mesh nodes · Load a parts manifest to detach parts'
  },
  nodeTip: {
    zh: '点选网格节点查看或批注',
    en: 'Select a mesh node to inspect it or add a note'
  },
  pickSurface: {
    zh: '请点在模型表面',
    en: 'Click a point on the model'
  },
  collapse: {
    zh: '收起零件',
    en: 'Restore layout'
  },
  nodeMode: {
    zh: '节点检视',
    en: 'Mesh nodes'
  },
  laidOut: {
    zh: '已展开',
    en: 'Laid out'
  },
  detached: {
    zh: '已拆出 {count} 件',
    en: ['{count} part detached', '{count} parts detached']
  },
  partCount: {
    zh: '{count} 件',
    en: ['{count} part', '{count} parts']
  },
  nodeCount: {
    zh: '{count} 个节点',
    en: ['{count} node', '{count} nodes']
  },
  pinLabel: {
    zh: '批注 {number}',
    en: 'Note {number}'
  },
  unsaved: {
    zh: '未保存的标记',
    en: 'Unsaved pin'
  },
  empty: {
    zh: '点击「新增标记」，在模型表面指出需要修改的位置。',
    en: 'Choose “Add pin” and click the spot on the model that needs attention.'
  },
  restore: {
    zh: '还原批注视角',
    en: 'Restore this view'
  },
  allowed: {
    zh: '允许修改 {ids}',
    en: 'Editable parts: {ids}'
  },
  locked: {
    zh: '只读 · 全部锁定',
    en: 'Read-only · All parts locked'
  },
  screenshot: {
    zh: '批注截图',
    en: 'Screenshot'
  },
  edit: {
    zh: '编辑',
    en: 'Edit'
  },
  copy: {
    zh: '复制给 Agent',
    en: 'Copy for agent'
  },
  delete: {
    zh: '删除',
    en: 'Delete'
  },
  replaceRef: {
    zh: '更换参考图',
    en: 'Replace reference image'
  },
  editNote: {
    zh: '编辑批注',
    en: 'Edit note'
  },
  hit: {
    zh: '标记位置：{part}',
    en: 'Pinned on {part}'
  },
  selected: {
    zh: '选中：{part}',
    en: 'Selected: {part}'
  },
  wholePart: {
    zh: '整个零件',
    en: 'Entire part'
  },
  wholeNode: {
    zh: '整个节点',
    en: 'Entire node'
  },
  noManifest: {
    zh: '未载入零件清单，仅记录节点位置。指定修改范围需要零件清单。',
    en: 'Without a parts manifest, you can annotate nodes but cannot authorize changes.'
  },
  saved: {
    zh: '批注已保存',
    en: 'Note saved'
  },
  tempSaved: {
    zh: '批注仅保留在当前页面，请导出交接包。',
    en: 'Saved in this tab only. Export a ZIP before leaving.'
  },
  deleteTitle: {
    zh: '删除这条批注？',
    en: 'Delete this note?'
  },
  deleteDetail: {
    zh: '对应的截图和参考图也会移除。',
    en: 'This also removes the screenshot and reference image.'
  },
  confirmDelete: {
    zh: '确认删除',
    en: 'Delete note'
  },
  copied: {
    zh: '已复制修改单。请用交接包传递图片。',
    en: 'Review copied. Export the ZIP to include images.'
  },
  copyTitle: {
    zh: '复制修改单',
    en: 'Copy review'
  },
  noNotes: {
    zh: '还没有批注',
    en: 'No notes yet'
  },
  noNotesDetail: {
    zh: '先在模型上标记问题，或选中一个零件后点击「批注此件」。',
    en: 'Place a pin on the model, or select a part and choose “Add note”.'
  },
  startPin: {
    zh: '开始标记',
    en: 'Place a pin'
  },
  location: {
    zh: '定位 {id}',
    en: 'Location: {id}'
  },
  readOnly: {
    zh: '只读',
    en: 'Read-only'
  },
  zip: {
    zh: '下载 ZIP',
    en: 'Download ZIP'
  },
  legacyZip: {
    zh: '兼容旧版的 ZIP',
    en: 'Legacy ZIP'
  },
  legacyHint: {
    zh: '旧版只接受中文修改单。',
    en: 'Sharing with v0.2.0-alpha.2 or earlier? Choose “Legacy ZIP” for a Chinese report.'
  },
  exportTitle: {
    zh: '导出交接包 · {count} 条批注',
    en: ['Export {count} note', 'Export {count} notes']
  },
  zipContent: {
    zh: 'ZIP 含修改单、截图和参考图，不含模型。分享前请核对每条批注的修改权限。',
    en: 'The ZIP includes the review, screenshots and reference images. Share the model separately. Check each note’s permissions before sharing.'
  },
  markdown: {
    zh: '仅 Markdown',
    en: 'Markdown only'
  },
  json: {
    zh: '仅 JSON',
    en: 'JSON only'
  },
  imported: {
    zh: '已导入 {count} 条批注',
    en: ['Imported {count} note', 'Imported {count} notes']
  },
  replaceTitle: {
    zh: '替换当前批注？',
    en: 'Replace current notes?'
  },
  replaceDetail: {
    zh: '将用导入的 {incoming} 条批注替换现有的 {existing} 条。请先导出需要保留的记录。',
    en: 'Current notes: {existing}. Incoming notes: {incoming}. Importing replaces all current notes. Export a backup first.'
  },
  replace: {
    zh: '确认替换',
    en: 'Replace all'
  },
  open: {
    zh: '打开',
    en: 'Open'
  },
  openFailed: {
    zh: '模型未打开',
    en: 'Could not open model'
  },
  retry: {
    zh: '重新选择',
    en: 'Choose another file'
  },
  localTitle: {
    zh: '打开本地模型',
    en: 'Open a local model'
  },
  localInfo: {
    zh: '请选择自包含的静态 GLB。没有清单时，每个网格节点单独显示。文件仅在浏览器中读取，刷新后需要重新选择。',
    en: 'Choose a self-contained static GLB. Without a manifest, each mesh node is listed separately. Files stay in your browser. Select them again after reloading.'
  },
  glb: {
    zh: '模型 GLB',
    en: 'GLB model'
  },
  manifest: {
    zh: '零件清单 JSON（可选）',
    en: 'Parts manifest (JSON, optional)'
  },
  startup: {
    zh: '载入启动模型',
    en: 'Load startup model'
  },
  temporary: {
    zh: '仅保存在当前页面，请及时导出',
    en: 'Saved in this tab only. Export before leaving.'
  },
  otherTemporary: {
    zh: '其他模型有临时批注，关闭前请先导出',
    en: 'Other models have temporary notes. Export them before closing.'
  },
  storageFailed: {
    zh: '无法使用本地存储，请及时导出批注。',
    en: 'Browser storage is unavailable. Export your notes before leaving.'
  },
  annotateNode: {
    zh: '批注节点',
    en: 'Add note'
  },
  layoutTitle: {
    zh: '展开全部零件',
    en: 'Lay out all parts'
  },
  layoutDisabled: {
    zh: '添加零件清单后启用',
    en: 'Requires a parts manifest'
  },
  manifestMode: {
    zh: '零件清单',
    en: 'Parts manifest'
  },
  meshMode: {
    zh: '网格节点',
    en: 'Mesh nodes'
  },
  helpTitle: {
    zh: '使用 MeshReview',
    en: 'Using MeshReview'
  },
  helpView: {
    zh: '拖动旋转，右键拖动平移，滚轮缩放。按 F 让模型适合画面。单击零件可拆出，再点一次装回。全部展开后，单击只会选中零件。',
    en: 'Drag to orbit, right-drag to pan and scroll to zoom. Press F to fit the model. Click a part to detach it or put it back. When parts are laid out, clicking only selects them.'
  },
  helpPin: {
    zh: '按 P 后点击模型表面，填写说明并勾选允许修改的零件。不勾选时全部只读。点击已保存的批注可还原视角。',
    en: 'Press P, click a surface and add a note. Check only the parts that may change. Leave all unchecked for read-only review. Click a saved note to restore its view.'
  },
  helpSend: {
    zh: '导出 ZIP 与协作者交接。MCP 会话中也可在批注面板主动发送。保存批注不会自动发送。',
    en: 'Export a ZIP to share your review. In an MCP session, use “Send to agent” in the Notes tab. Saving notes never sends them automatically.'
  },
  helpCompare: {
    zh: '用「版本对比」按单条批注核对修改范围。打开「三维热力图」查看表面距离或修改范围。切换原版和修订版，可以查看按装配位置测量的两个方向的距离。',
    en: 'Use Compare to check a revision against one note. Open the 3D heatmap to inspect surface distances or edit scope. Switch between the original and revision to see both directions of measurement in the assembled model.'
  },
  helpStorage: {
    zh: '批注按模型和零件清单内容保存在此浏览器。清除网站数据或换电脑前请导出备份。',
    en: 'This browser stores notes by model and manifest content. Export a backup before clearing site data or changing computers.'
  },
  startupFailed: {
    zh: '无法启动工作台，请使用支持 WebGL 2 的浏览器。',
    en: 'Could not start the workspace. Use a browser with WebGL 2.'
  },
  imageFailed: {
    zh: '无法读取图片。请检查图片是否完整。',
    en: 'Could not decode the image. Check that the file is intact.'
  },
  requestFailed: {
    zh: '无法读取资源。请检查本机服务是否仍在运行。',
    en: 'Could not load the resource. Check that the local server is still running.'
  },
  storageError: {
    zh: '无法保存批注，请检查浏览器存储空间和权限。',
    en: 'Could not save the note. Check browser storage space and permissions.'
  },
  nodeLabel: {
    zh: '节点 · {index}',
    en: 'Node · {index}'
  },
  body: {
    zh: '机身',
    en: 'Camera body'
  },
  cap: {
    zh: '顶盖',
    en: 'Top cover'
  },
  grip: {
    zh: '握把',
    en: 'Grip'
  },
  shutter: {
    zh: '快门',
    en: 'Shutter button'
  },
  flash: {
    zh: '取景窗',
    en: 'Viewfinder'
  },
  mount: {
    zh: '镜座',
    en: 'Lens mount'
  },
  ring: {
    zh: '外圈',
    en: 'Outer ring'
  },
  optic: {
    zh: '镜头',
    en: 'Lens'
  },
  glass: {
    zh: '镜片',
    en: 'Lens glass'
  },
  original: {
    zh: '原版',
    en: 'Original'
  },
  revision: {
    zh: '修订版',
    en: 'Revision'
  },
  previewFailed: {
    zh: '无法生成预览',
    en: 'Preview unavailable'
  },
  expired: {
    zh: '已停止显示旧修订版。请回到批注面板核对当前版本。',
    en: 'This revision is out of date. Return to Notes to check the current version.'
  },
  backNotes: {
    zh: '回到批注',
    en: 'Back to notes'
  },
  allLocked: {
    zh: '全部锁定',
    en: 'All parts locked'
  },
  check: {
    zh: '检查改动',
    en: 'Check changes'
  },
  geometry: {
    zh: '几何',
    en: 'Geometry'
  },
  material: {
    zh: '材质',
    en: 'Material'
  },
  hierarchy: {
    zh: '层级',
    en: 'Hierarchy'
  },
  transform: {
    zh: '变换',
    en: 'Transform'
  },
  added: {
    zh: '新增',
    en: 'Added'
  },
  removed: {
    zh: '移除',
    en: 'Removed'
  },
  outside: {
    zh: '超出授权',
    en: 'Out of scope'
  },
  uncertain: {
    zh: '请核对以下零件的对应关系：{ids}',
    en: 'Check the part matches for {ids}'
  },
  previewLoading: {
    zh: '正在生成同视角预览…',
    en: 'Rendering both versions from the same angle…'
  },
  heatTitle: {
    zh: '三维差异热力图',
    en: '3D difference heatmap'
  },
  heat: {
    zh: '三维热力图',
    en: '3D heatmap'
  },
  partsChanged: {
    zh: '对比结果 · {count} 件变化',
    en: ['Comparison · {count} part changed', 'Comparison · {count} parts changed']
  },
  nodesChanged: {
    zh: '对比结果 · {count} 个节点变化',
    en: ['Comparison · {count} node changed', 'Comparison · {count} nodes changed']
  },
  demoTask: {
    zh: '示例任务 · 只允许修改镜片 Glass@1',
    en: 'Sample task · Only the lens glass (Glass@1) may change'
  },
  outsideCount: {
    zh: '有 {count} 项超出授权',
    en: ['{count} change is out of scope', '{count} changes are out of scope']
  },
  reviewCount: {
    zh: '有 {count} 项需要复核',
    en: ['{count} item needs review', '{count} items need review']
  },
  within: {
    zh: '变更在授权范围内',
    en: 'All changes are within scope'
  },
  noChanges: {
    zh: '未检测到零件变化',
    en: 'No part changes detected'
  },
  noNodeChanges: {
    zh: '未检测到节点变化',
    en: 'No node changes detected'
  },
  checkHint: {
    zh: '这里只检查修改范围。请查看模型，确认修改效果。',
    en: 'This check covers edit scope only. Inspect the model to confirm the result.'
  },
  nodeCheckHint: {
    zh: '没有清单时只能比较网格节点，无法确认节点属于哪个零件。',
    en: 'Without a manifest, only mesh nodes can be compared. Part ownership cannot be verified.'
  },
  again: {
    zh: '重新对比',
    en: 'Compare again'
  },
  done: {
    zh: '完成',
    en: 'Done'
  },
  compareFailed: {
    zh: '无法核对版本',
    en: 'Comparison failed'
  },
  checking: {
    zh: '正在核对 Agent 修订版',
    en: 'Checking the agent’s revision'
  },
  compareHelp: {
    zh: '将修订版与 {name} 对照，检查几何、材质、层级和变换。每次按一条批注核对修改范围。',
    en: 'Compare geometry, materials, hierarchy and transforms against {name}. Choose one note to define the permitted changes.'
  },
  scope: {
    zh: '修改范围',
    en: 'Edit scope'
  },
  revisionGlb: {
    zh: '修订版 GLB',
    en: 'Revised GLB'
  },
  demo: {
    zh: '体验示例 · 只允许修改镜片',
    en: 'Try a sample · Only the lens glass may change'
  },
  lensOnly: {
    zh: '只改镜片',
    en: 'Change lens glass'
  },
  extraRing: {
    zh: '误改了外圈',
    en: 'Also change the ring'
  },
  bulge: {
    zh: '形变热力图',
    en: 'Deformation heatmap'
  },
  notComparable: {
    zh: '不可比',
    en: 'N/A'
  },
  distance: {
    zh: '表面距离',
    en: 'Surface distance'
  },
  resetView: {
    zh: '重置视角',
    en: 'Reset view'
  },
  heatCanvas: {
    zh: '可旋转缩放的差异热力图',
    en: '3D difference heatmap. Drag to orbit and scroll to zoom.'
  },
  measuring: {
    zh: '正在计算双向表面距离…',
    en: 'Measuring surface distances in both directions…'
  },
  peak: {
    zh: '双向采样最大值 · 模型单位',
    en: 'Peak in either direction · model units'
  },
  scale: {
    zh: '色阶上限',
    en: 'Scale maximum'
  },
  inScope: {
    zh: '授权内',
    en: 'In scope'
  },
  pending: {
    zh: '待复核',
    en: 'Review'
  },
  onlyOutside: {
    zh: '只看越界',
    en: 'Out of scope only'
  },
  all: {
    zh: '显示全部',
    en: 'Show all'
  },
  heatHint: {
    zh: '拖动旋转 · 滚轮缩放 · 点击查看零件峰值',
    en: 'Drag to orbit · Scroll to zoom · Select a part to see its peak'
  },
  heatBack: {
    zh: '返回对比',
    en: 'Back to comparison'
  },
  scopeHint: {
    zh: '按整件显示，包括材质、层级和变换的变化。',
    en: 'Colors apply to whole parts and include material, hierarchy and transform changes.'
  },
  noMatch: {
    zh: '没有能可靠匹配的表面。',
    en: 'No surfaces could be matched reliably.'
  },
  noMovement: {
    zh: '未测到位移。请切换到「修改范围」查看材质等变化。',
    en: 'No displacement detected. Select Edit scope to see material and other changes.'
  },
  distanceHint: {
    zh: '按装配位置测量，在三角面内插值。',
    en: 'Measured in the assembled model and interpolated across triangles.'
  },
  purple: {
    zh: '紫色表示无法测量。',
    en: 'Purple marks surfaces that could not be measured.'
  },
  heatChanges: {
    zh: '{count} 项变动',
    en: ['{count} change', '{count} changes']
  },
  heatReview: {
    zh: '{count} 项变动或待复核',
    en: ['{count} affected item', '{count} affected items']
  },
  heatFailed: {
    zh: '热力图不可用',
    en: 'Heatmap unavailable'
  },
  switching: {
    zh: '正在切换版本…',
    en: 'Switching versions…'
  },
  sending: {
    zh: '发送中…',
    en: 'Sending…'
  },
  manage: {
    zh: '管理发送',
    en: 'Manage'
  },
  notSent: {
    zh: 'MCP · 尚未发送',
    en: 'MCP · Not sent'
  },
  sent: {
    zh: '已发送 {count} 条',
    en: ['{count} note sent', '{count} notes sent']
  },
  different: {
    zh: 'Agent 持有其他版本',
    en: 'Agent has a different version'
  },
  agentReply: {
    zh: 'Agent · {text}',
    en: 'Agent · {text}'
  },
  compareAgent: {
    zh: '对比修订版',
    en: 'Compare revision'
  },
  agentUpdate: {
    zh: 'Agent 有新回复或修订，请查看批注。',
    en: 'The agent sent an update. Check Notes.'
  },
  withdrawn: {
    zh: '已撤回当前批次',
    en: 'Submission withdrawn'
  },
  submitted: {
    zh: '已发送至本次 MCP 会话',
    en: 'Sent to this MCP session'
  },
  sendTitle: {
    zh: '发送至本次 MCP 会话',
    en: 'Send to this MCP session'
  },
  sendInfo: {
    zh: '将发送全部已保存的批注、位置、修改权限、截图和参考图。连接的 Agent 可以读取这些内容，其服务商可能在云端处理数据。',
    en: 'This sends all saved notes, locations, permissions, screenshots and reference images. The connected agent can read them and its provider may process them in the cloud.'
  },
  replyOnly: {
    zh: '当前会话仅支持文字回复。回传模型还需要零件清单及启动参数 --root。',
    en: 'This session supports text replies only. To return a model, start with a parts manifest and --root.'
  },
  resendInfo: {
    zh: '重新发送或撤回会清空本批的回复和修订。Agent 已读取的内容无法收回。',
    en: 'Resending or withdrawing clears replies and revisions for this submission. It cannot erase data the agent has already read.'
  },
  withdraw: {
    zh: '撤回本批',
    en: 'Withdraw'
  },
  confirmSend: {
    zh: '确认发送 {count} 条',
    en: ['Send {count} note', 'Send {count} notes']
  },
  chooseFile: {
    zh: '选择文件',
    en: 'Choose file'
  },
  noFile: {
    zh: '未选择文件',
    en: 'No file selected'
  }
}
