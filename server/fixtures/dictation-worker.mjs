// Stands in for server/dictation-worker.ts: reports each stream's byte count instead of speech.
const streams = new Map()
process.on('message', message => {
  if (message.type === 'start') streams.set(message.id, { bytes: 0, rate: message.sampleRate })
  else if (message.type === 'cancel') streams.delete(message.id)
  else if (message.type === 'audio') {
    if (message.pcm.length === 2) process.exit(3)
    streams.get(message.id).bytes += message.pcm.length
    process.send({ type: 'text', id: message.id, text: `+${message.pcm.length}` })
  } else {
    const { bytes, rate } = streams.get(message.id)
    process.send({ type: 'text', id: message.id, text: ` ${bytes}@${rate}` })
    process.send({ type: 'done', id: message.id })
  }
})
process.on('disconnect', () => process.exit(0))
