// MeshReview v1 writes a deliberately small ZIP32 subset. Read stored byte
// ranges directly, without inflating or allocating from claimed entry sizes.
import { zipSync } from 'three/addons/libs/fflate.module.js'
import { hash } from './diff.mjs'
import { validateReview, toMarkdown } from './review.mjs'

const MiB = 1024 ** 2, maxZip = 128 * MiB, maxIssues = 200
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const pngPath = /^(?:images|references)\/[a-f0-9-]{36}\.png$/
const required = ['review.json', 'README.md', 'checksums.json']
const entryLimit = name => name === 'checksums.json' ? 65536 : name.endsWith('.png') ? 16 * MiB : 8 * MiB

function check(ok, message = '修改包结构损坏或格式不支持，请使用工作台直接导出的 ZIP') {
  if (!ok) throw new Error(message)
}

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let i = 0; i < 8; i++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0)
  return value
})
function crc32(bytes) {
  let crc = 0xffffffff
  for (let i = 0; i < bytes.length; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[i]) & 255]
  return ~crc >>> 0
}

function storedEntries(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u16 = p => view.getUint16(p, true)
  const u32 = p => view.getUint32(p, true)
  const end = bytes.length - 22
  check(end >= 0 && u32(end) === 0x06054b50 && u32(end + 4) === 0 && u16(end + 20) === 0)
  const count = u16(end + 10), directory = u32(end + 16)
  check(count >= required.length && count <= required.length + maxIssues * 2 && count === u16(end + 8))
  check(directory + u32(end + 12) === end)

  const files = new Map()
  let central = directory, local = 0
  for (let i = 0; i < count; i++) {
    check(central + 46 <= end && u32(central) === 0x02014b50 && u16(central + 4) === 20)
    check(local + 30 <= directory && u32(local) === 0x04034b50 && u32(central + 42) === local)
    // Version, flags, method, timestamp, CRC, sizes and name/extra lengths must match.
    for (let k = 0; k < 26; k++) check(bytes[local + 4 + k] === bytes[central + 6 + k])
    check(u16(local + 4) === 20 && u32(local + 6) === 0 && u16(local + 28) === 0)
    check(u32(central + 32) === 0 && u16(central + 36) === 0 && u32(central + 38) === 0)
    const len = u16(local + 26), size = u32(local + 18), start = local + 30 + len
    check(len <= 64 && central + 46 + len <= end && size === u32(local + 22) && start + size <= directory)
    const name = String.fromCharCode(...bytes.subarray(local + 30, start))
    for (let k = 0; k < len; k++) check(bytes[central + 46 + k] === bytes[local + 30 + k])
    check(required.includes(name) || pngPath.test(name), '修改包含有未允许的路径')
    check(!files.has(name), '修改包含有重复文件')
    check(size > 0 && size <= entryLimit(name), '修改包内文件为空或过大')
    const data = bytes.subarray(start, start + size)
    check(crc32(data) === u32(local + 14), '文件 CRC 校验失败')
    files.set(name, data)
    local = start + size
    central += 46 + len
  }
  check(local === directory && central === end && required.every(name => files.has(name)))
  return files
}

// Generate the exact canonical manifest from vetted ZIP members on both paths.
// Never follow paths from a supplied checksum file. Hashes verify consistency only.
async function checksums(entries) {
  const files = {}
  for (const name of [...entries.keys()].sort()) {
    if (name !== 'checksums.json') files[name] = await hash(entries.get(name))
  }
  return JSON.stringify({ algorithm: 'SHA-256', files }, null, 2)
}

async function png(bytes, source) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const word = p => view.getUint32(p)
  check(bytes.length >= 45 && word(0) === 0x89504e47 && word(4) === 0x0d0a1a0a &&
    word(8) === 13 && word(12) === 0x49484452, '截图或参考图不是 PNG')
  const w = word(16), h = word(20)
  check(w && h && w <= 8192 && h <= 8192 && w * h <= 4096 ** 2, 'PNG 图片尺寸超出范围')
  let p = 8, pixels = 0, done = false
  while (p + 12 <= bytes.length) {
    const size = word(p), tag = String.fromCharCode(...bytes.subarray(p + 4, p + 8)), end = p + 8 + size
    check(end + 4 <= bytes.length && crc32(bytes.subarray(p + 4, end)) === word(end), 'PNG 数据损坏')
    check((tag !== 'IHDR' || p === 8) && tag !== 'acTL', '只支持单帧 PNG')
    if (tag === 'IDAT') pixels += size
    p = end + 4
    if (tag === 'IEND') {
      done = size === 0
      break
    }
  }
  check(done && pixels && p === bytes.length, 'PNG 数据不完整')
  const blob = source ?? new Blob([bytes], { type: 'image/png' })
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob)
    bitmap.close()
  }
  return blob
}

function attachments(review) {
  check(review.issues.length <= maxIssues, '每包最多 200 条批注')
  return review.issues.flatMap(i => i.reference ? [i.image, i.reference] : [i.image])
}

export async function exportZip(review, images) {
  const clean = validateReview(review, review.model)
  const paths = attachments(clean)
  // Pin immutable blobs before the first await, even if a comment is edited mid-export.
  const sources = new Map(paths.map(path => [path, images.get(path)]))
  const files = {
    'review.json': encoder.encode(JSON.stringify(clean, null, 2)),
    'README.md': encoder.encode(toMarkdown(clean))
  }
  // Stored size includes both ASCII filenames and the end record.
  const overhead = name => 76 + name.length * 2
  let size = 22 + overhead('checksums.json')
  for (const name of [...Object.keys(files), ...paths]) {
    const length = files[name]?.length ?? sources.get(name)?.size
    check(length && length <= entryLimit(name), '附件缺失、为空或过大，图片上限 16 MiB，文本上限 8 MiB')
    size += overhead(name) + length
  }
  check(size <= maxZip, '修改包超过 128 MiB')
  for (const path of paths) {
    const source = sources.get(path)
    const bytes = new Uint8Array(await source.arrayBuffer())
    await png(bytes, source)
    files[path] = bytes
  }
  files['checksums.json'] = encoder.encode(await checksums(new Map(Object.entries(files))))
  check(size + files['checksums.json'].length <= maxZip, '修改包超过 128 MiB')
  return new Blob([zipSync(files, { level: 0, mtime: new Date(2000, 0, 1) })], { type: 'application/zip' })
}

export async function importZip(file, model) {
  check(file instanceof Blob && file.size <= maxZip, '请选择不超过 128 MiB 的修改包')
  const files = storedEntries(new Uint8Array(await file.arrayBuffer()))
  check(decoder.decode(files.get('checksums.json')) === await checksums(files), '修改包 SHA-256 清单校验失败')
  let payload
  try {
    payload = JSON.parse(decoder.decode(files.get('review.json')))
  } catch { throw new Error('review.json 损坏') }
  const review = validateReview(payload, model)
  const paths = attachments(review)
  check(files.size === required.length + paths.length && paths.every(name => files.has(name)), '修改包附件与批注不符')
  // The same model may have been renamed locally. Its report uses the original name.
  check(decoder.decode(files.get('README.md')) === toMarkdown(payload), 'README.md 与批注不符')
  const images = new Map()
  for (const path of paths) images.set(path, await png(files.get(path)))
  return { review, images }
}
