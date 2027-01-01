import { createReadStream, createWriteStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createInflateRaw } from 'node:zlib'

/** Write the files whose base name matches into one flat folder. Archives over 4 GB are not supported. */
export async function extractZipFiles(archive: string, directory: string, wanted: RegExp): Promise<void> {
  const file = await fs.open(archive)
  try {
    const read = async (position: number, length: number) => {
      const bytes = Buffer.alloc(length)
      if ((await file.read(bytes, 0, length, position)).bytesRead !== length) throw new Error(`${path.basename(archive)}: truncated archive`)
      return bytes
    }
    const { size } = await file.stat()
    // The end record may be followed by a comment of up to 65,535 bytes.
    const tail = await read(Math.max(0, size - 65_557), Math.min(size, 65_557))
    const end = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]))
    if (end < 0) throw new Error(`${path.basename(archive)}: not a zip archive`)
    const entries = await read(tail.readUInt32LE(end + 16), tail.readUInt32LE(end + 12))
    for (let at = 0; at < entries.length;) {
      const method = entries.readUInt16LE(at + 10), compressed = entries.readUInt32LE(at + 20), nameLength = entries.readUInt16LE(at + 28)
      const header = entries.readUInt32LE(at + 42), name = path.posix.basename(entries.toString('utf8', at + 46, at + 46 + nameLength))
      at += 46 + nameLength + entries.readUInt16LE(at + 30) + entries.readUInt16LE(at + 32)
      if (!compressed || !wanted.test(name)) continue
      if (method !== 0 && method !== 8) throw new Error(`${name}: unsupported compression`)
      const local = await read(header, 30)
      const start = header + 30 + local.readUInt16LE(26) + local.readUInt16LE(28)
      await pipeline(
        createReadStream(archive, { start, end: start + compressed - 1 }),
        method === 8 ? createInflateRaw() : new PassThrough(),
        createWriteStream(path.join(directory, name)),
      )
    }
  } finally { await file.close() }
}
