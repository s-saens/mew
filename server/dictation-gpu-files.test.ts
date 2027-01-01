import './test-isolated-data.ts'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { deflateRawSync } from 'node:zlib'
import { replaceDepthwiseConvolutions } from './onnx-convolution.ts'
import { extractZipFiles } from './zip-files.ts'

function archive(files: { name: string; data: Buffer; deflate?: boolean }[]): Buffer {
  const parts: Buffer[] = [], directory: Buffer[] = []
  let offset = 0
  for (const { name, data, deflate } of files) {
    const body = deflate ? deflateRawSync(data) : data, local = Buffer.alloc(30), entry = Buffer.alloc(46)
    local.writeUInt32LE(0x04034b50); local.writeUInt16LE(name.length, 26)
    entry.writeUInt32LE(0x02014b50); entry.writeUInt16LE(deflate ? 8 : 0, 10); entry.writeUInt32LE(body.length, 20); entry.writeUInt16LE(name.length, 28); entry.writeUInt32LE(offset, 42)
    parts.push(local, Buffer.from(name), body); directory.push(entry, Buffer.from(name))
    offset += 30 + name.length + body.length
  }
  const end = Buffer.alloc(22), entries = Buffer.concat(directory)
  end.writeUInt32LE(0x06054b50); end.writeUInt32LE(entries.length, 12); end.writeUInt32LE(offset, 16)
  return Buffer.concat([...parts, entries, end])
}

test('only the wanted files leave an archive, without its folders', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-zip-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const file = path.join(directory, 'a.zip'), library = Buffer.alloc(300_000, 'library')
  await fs.writeFile(file, archive([{ name: '../x/libone.so', data: library, deflate: true }, { name: 'readme', data: Buffer.from('no') }, { name: 'b/libtwo.so', data: Buffer.from('two') }]))
  await extractZipFiles(file, directory, /^lib\w+\.so$/)
  assert.deepEqual((await fs.readdir(directory)).sort(), ['a.zip', 'libone.so', 'libtwo.so'])
  assert.ok((await fs.readFile(path.join(directory, 'libone.so'))).equals(library))
  await fs.writeFile(file, 'not a zip')
  await assert.rejects(extractZipFiles(file, directory, /./), /not a zip archive/)
})

test('depthwise convolutions become Gather, Mul, and ReduceSum, and the rest of the model stays', () => {
  const field = (number: number, body: string | Buffer) => Buffer.concat([Buffer.from([number * 8 + 2, Buffer.byteLength(body)]), Buffer.from(body as string)])
  const conv = (name: string) => field(1, Buffer.concat([field(1, 'in'), field(1, 'weight'), field(2, 'out'), field(3, name), field(4, 'Conv')]))
  const header = Buffer.from([8, 10]), pointwise = conv('/pointwise_conv/Conv')
  const edited = replaceDepthwiseConvolutions(Buffer.concat([header, field(7, Buffer.concat([pointwise, conv('/depthwise_conv/Conv')]))]), 4)
  assert.ok(edited.subarray(0, 2).equals(header))
  assert.ok(edited.includes(pointwise))
  const text = edited.toString('latin1')
  assert.equal(text.match(/Conv/g)?.length, 2, 'the pointwise node alone is left, with its name')
  assert.deepEqual(['Gather', 'Mul', 'ReduceSum'].map(type => text.split(type).length - 1), [1, 1, 1])
  assert.throws(() => replaceDepthwiseConvolutions(Buffer.concat([header, field(7, pointwise)]), 4), /no depthwise/)
})
