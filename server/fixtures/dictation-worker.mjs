// Stands in for server/dictation-worker.ts: reports each stream's byte count, rate, and language instead of speech.
// A question mark after the language means that any language may be spoken.
import path from 'node:path'

const streams = new Map()
process.on('message', message => {
  if (message.type === 'start') streams.set(message.id, { bytes: 0, rate: message.sampleRate, language: message.language + (message.detect ? '?' : '') })
  else if (message.type === 'cancel') streams.delete(message.id)
  else if (message.type === 'audio') {
    if (message.pcm.length === 2) process.exit(3)
    streams.get(message.id).bytes += message.pcm.length
    process.send({ type: 'text', id: message.id, text: `+${message.pcm.length}` })
  } else {
    const { bytes, rate, language } = streams.get(message.id)
    process.send({ type: 'text', id: message.id, text: ` ${bytes}@${rate} ${language}` })
    // The second argument is the correction model, the third the device.
    if (process.argv[4] === 'cuda') console.error('Available providers: CPU. Fallback to cpu!')
    if (process.argv[3]) process.send({ type: 'revise', id: message.id, before: `${bytes}`, after: path.basename(process.argv[3]) })
    process.send({ type: 'done', id: message.id })
  }
})
process.on('disconnect', () => process.exit(0))
