// A minimal editor for the ONNX file format (Protocol Buffers), just enough for one change to a model.

const LENGTH_DELIMITED = 2

interface Field { number: number; body: Buffer; raw: Buffer }

function* fields(message: Buffer): Generator<Field> {
  let at = 0
  const varint = () => {
    for (let value = 0, scale = 1; ; scale *= 128) {
      const byte = message[at++]
      if (byte === undefined) throw new Error('ONNX: truncated file')
      value += (byte & 127) * scale
      if (byte < 128) return value
    }
  }
  while (at < message.length) {
    const start = at, key = varint(), wire = key % 8
    let body: Buffer = Buffer.alloc(0)
    if (wire === LENGTH_DELIMITED) {
      const length = varint()
      body = message.subarray(at, at + length)
      at += length
    } else if (wire === 0) varint()
    else at += wire === 1 ? 8 : 4
    yield { number: Math.floor(key / 8), body, raw: message.subarray(start, at) }
  }
}

function varint(value: number): Buffer {
  const bytes: number[] = []
  for (; value > 127; value = Math.floor(value / 128)) bytes.push(value % 128 | 128)
  return Buffer.from([...bytes, value])
}
const number = (field: number, value: number) => Buffer.concat([varint(field * 8), varint(value)])
function bytes(field: number, value: string | Buffer): Buffer {
  const body = Buffer.from(value as string)
  return Buffer.concat([varint(field * 8 + LENGTH_DELIMITED), varint(body.length), body])
}

// Field numbers from onnx.proto.
const MODEL_GRAPH = 7, GRAPH_NODE = 1, GRAPH_INITIALIZER = 5
const NODE_INPUT = 1, NODE_OUTPUT = 2, NODE_NAME = 3, NODE_TYPE = 4, NODE_ATTRIBUTE = 5

function node(type: string, inputs: string[], output: string, attributes: Record<string, number> = {}): Buffer {
  return bytes(GRAPH_NODE, Buffer.concat([
    ...inputs.map(input => bytes(NODE_INPUT, input)), bytes(NODE_OUTPUT, output), bytes(NODE_TYPE, type),
    ...Object.entries(attributes).map(([name, value]) => bytes(NODE_ATTRIBUTE, Buffer.concat([bytes(1, name), number(3, value), number(20, 2)]))),
  ]))
}
function integers(name: string, shape: number[], values: number[]): Buffer {
  const data = Buffer.from(BigInt64Array.from(values, BigInt).buffer)
  return bytes(GRAPH_INITIALIZER, Buffer.concat([...shape.map(size => number(1, size)), number(2, 7), bytes(8, name), bytes(9, data)]))
}

const KERNEL = 9

/**
 * cuDNN takes about 10 ms for each depthwise convolution over time of the live model, more than for
 * everything else in the model together. The same sum from Gather, Mul, and ReduceSum takes microseconds.
 * Written for the nodes of that one pinned file: kernel 9, stride 1, no padding, no bias, and always
 * `frames` output frames.
 */
export function replaceDepthwiseConvolutions(model: Buffer, frames: number): Buffer {
  let replaced = 0
  const edited = Buffer.concat([...fields(model)].map(part => {
    if (part.number !== MODEL_GRAPH) return part.raw
    const graph = [...fields(part.body)].map(item => {
      if (item.number !== GRAPH_NODE) return item.raw
      const parts = [...fields(item.body)], text = (field: number) => parts.filter(({ number }) => number === field).map(({ body }) => body.toString())
      if (text(NODE_TYPE)[0] !== 'Conv' || !text(NODE_NAME)[0]?.includes('depthwise')) return item.raw
      replaced++
      const [input, weight] = text(NODE_INPUT), [output] = text(NODE_OUTPUT)
      return Buffer.concat([
        node('Gather', [input, 'mew_windows'], `${output}_windows`, { axis: 2 }),
        node('Mul', [`${output}_windows`, weight], `${output}_products`),
        node('ReduceSum', [`${output}_products`, 'mew_last_axis'], output, { keepdims: 0 }),
      ])
    })
    const windows = Array.from({ length: frames * KERNEL }, (_, index) => Math.floor(index / KERNEL) + index % KERNEL)
    return bytes(MODEL_GRAPH, Buffer.concat([...graph, integers('mew_windows', [frames, KERNEL], windows), integers('mew_last_axis', [1], [3])]))
  }))
  if (!replaced) throw new Error('ONNX: no depthwise convolution found')
  return edited
}
