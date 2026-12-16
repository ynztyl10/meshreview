// MeshReview v1 writes a deliberately small ZIP32 subset. Read stored byte
// ranges directly, without inflating or allocating from claimed entry sizes.
import { failure } from './errors.mjs'
import { zipSync } from 'three/addons/libs/fflate.module.js'
import { canonical, hash } from './diff.mjs'
import { validateReview, toMarkdown } from './review.mjs'
import { matchesReport } from './report.mjs'

const MiB = 1024 ** 2, maxIssues = 200
export const maxZip = 128 * MiB
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const pngPath = /^(?:images|references)\/[a-f0-9-]{36}\.png$/
const required = ['review.json', 'README.md', 'checksums.json']
const entryLimit = name => name === 'checksums.json' ? 65536 : name.endsWith('.png') ? 16 * MiB : 8 * MiB

/** @param {unknown} ok @param {import('./error-schema.mjs').ErrorCode} [code] */
function check(ok, code = 'INVALID_ZIP') {
  if (!ok) throw failure(code)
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
    check(required.includes(name) || pngPath.test(name), 'ZIP_PATH')
    check(!files.has(name), 'ZIP_DUPLICATE')
    check(size > 0 && size <= entryLimit(name), 'ZIP_ENTRY_SIZE')
    const data = bytes.subarray(start, start + size)
    check(crc32(data) === u32(local + 14), 'ZIP_CRC')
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
    word(8) === 13 && word(12) === 0x49484452, 'PNG_HEADER')
  const w = word(16), h = word(20)
  check(w && h && w <= 8192 && h <= 8192 && w * h <= 4096 ** 2, 'PNG_DIMENSIONS')
  let p = 8, pixels = 0, done = false
  while (p + 12 <= bytes.length) {
    const size = word(p), tag = String.fromCharCode(...bytes.subarray(p + 4, p + 8)), end = p + 8 + size
    check(end + 4 <= bytes.length && crc32(bytes.subarray(p + 4, end)) === word(end), 'PNG_CRC')
    check((tag !== 'IHDR' || p === 8) && tag !== 'acTL', 'PNG_ANIMATED')
    if (tag === 'IDAT') pixels += size
    p = end + 4
    if (tag === 'IEND') {
      done = size === 0
      break
    }
  }
  check(done && pixels && p === bytes.length, 'PNG_TRUNCATED')
  const blob = source ?? new Blob([bytes], { type: 'image/png' })
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob)
    bitmap.close()
  }
  return blob
}

function attachments(review) {
  check(review.issues.length <= maxIssues, 'ISSUE_LIMIT')
  return review.issues.flatMap(i => i.reference ? [i.image, i.reference] : [i.image])
}

// A submission's identity includes the normalized review and every referenced
// attachment. Presentation (README, ZIP headers and entry order) is deliberately
// excluded. The ZIP reader still checks every entry against its manifest.
export async function contentDigest(review, images) {
  const clean = validateReview(review, review.model)
  const sources = attachments(clean).map(path => [path, images.get(path)])
  const files = {}
  for (const [path, blob] of sources) {
    check(blob?.size && blob.size <= entryLimit(path), 'ATTACHMENT_SIZE')
    files[path] = await hash(await blob.arrayBuffer())
  }
  return hash(canonical({ review: clean, files }))
}

export async function exportZip(review, images, language = 'zh') {
  const clean = validateReview(review, review.model)
  const paths = attachments(clean)
  // Pin immutable blobs before the first await, even if a comment is edited mid-export.
  const sources = new Map(paths.map(path => [path, images.get(path)]))
  const files = {
    'review.json': encoder.encode(JSON.stringify(clean, null, 2)),
    'README.md': encoder.encode(toMarkdown(clean, language))
  }
  // Stored size includes both ASCII filenames and the end record.
  const overhead = name => 76 + name.length * 2
  let size = 22 + overhead('checksums.json')
  for (const name of [...Object.keys(files), ...paths]) {
    const length = files[name]?.length ?? sources.get(name)?.size
    check(length && length <= entryLimit(name), 'ATTACHMENT_SIZE')
    size += overhead(name) + length
  }
  check(size <= maxZip, 'ZIP_TOO_LARGE')
  for (const path of paths) {
    const source = sources.get(path)
    const bytes = new Uint8Array(await source.arrayBuffer())
    await png(bytes, source)
    files[path] = bytes
  }
  files['checksums.json'] = encoder.encode(await checksums(new Map(Object.entries(files))))
  check(size + files['checksums.json'].length <= maxZip, 'ZIP_TOO_LARGE')
  return new Blob([zipSync(files, { level: 0, mtime: new Date(2000, 0, 1) })], { type: 'application/zip' })
}

export async function importZip(file, model) {
  check(file instanceof Blob && file.size <= maxZip, 'ZIP_INPUT')
  const files = storedEntries(new Uint8Array(await file.arrayBuffer()))
  check(decoder.decode(files.get('checksums.json')) === await checksums(files), 'ZIP_CHECKSUM')
  let payload
  try {
    payload = JSON.parse(decoder.decode(files.get('review.json')))
  } catch { throw failure('REVIEW_JSON') }
  const review = validateReview(payload, model)
  const paths = attachments(review)
  check(files.size === required.length + paths.length && paths.every(name => files.has(name)), 'ZIP_ATTACHMENTS')
  // The same model may have been renamed locally. Its report uses the original name.
  const source = { ...review, model: { ...review.model, name:payload.model.name } }
  check(matchesReport(source, decoder.decode(files.get('README.md'))), 'ZIP_README')
  const images = new Map()
  for (const path of paths) images.set(path, await png(files.get(path)))
  return { review, images }
}
