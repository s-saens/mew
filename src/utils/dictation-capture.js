// AudioWorklet module: converts microphone input to 50 ms frames of 16-bit PCM.
// It loads by URL (see dictation.ts), so it stays plain JavaScript.
/* global AudioWorkletProcessor, registerProcessor, sampleRate */
class DictationCapture extends AudioWorkletProcessor {
  frame = new Int16Array(Math.round(sampleRate / 20))
  length = 0

  process([input]) {
    for (const value of input[0] ?? []) {
      this.frame[this.length++] = Math.max(-1, Math.min(1, value)) * 32767
      if (this.length < this.frame.length) continue
      this.port.postMessage(this.frame.buffer, [this.frame.buffer])
      this.frame = new Int16Array(Math.round(sampleRate / 20))
      this.length = 0
    }
    return true
  }
}
registerProcessor('dictation-capture', DictationCapture)
