import { createHash } from 'node:crypto'
import { createWriteStream, existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { replaceDepthwiseConvolutions } from './onnx-convolution.ts'
import { extractZipFiles } from './zip-files.ts'

export interface DictationModel {
  /** The folder it is installed in. */
  name: string
  /** Shown in the settings. */
  label: string
  url: string
  /** A file with its own `url` comes from there instead. */
  files: { name: string; size: number; sha256: string; url?: string }[]
  /** Turns the verified download into what the recognition process loads. */
  prepare?(directory: string): Promise<void>
}

/**
 * NVIDIA Nemotron 3.5 ASR Streaming 0.6B (OpenMDW-1.1), exported to int8 ONNX by the sherpa-onnx
 * maintainer. The revision and hashes match the official sherpa-onnx release archive (ADR 0304).
 */
export const DICTATION_MODEL: DictationModel = {
  name: 'nemotron-3.5-asr-streaming-0.6b-320ms-int8',
  label: 'Nemotron 3.5 ASR Streaming 0.6B',
  url: 'https://huggingface.co/csukuangfj2/sherpa-onnx-nemotron-3.5-asr-streaming-0.6b-320ms-int8-2026-06-11/resolve/424ce58898995b713f84341f2e1492f9207a26aa/',
  files: [
    { name: 'tokens.txt', size: 131_440, sha256: '729cc103155bafa785f9cd45746cd41cabe97eab7182fc04d594129587958f8a' },
    { name: 'joiner.int8.onnx', size: 9_504_438, sha256: '4101c7c679a0bc30483794b27a059e34e79232aa2068d78d51231a22c8b0d7ce' },
    { name: 'decoder.int8.onnx', size: 14_978_075, sha256: '19f9c98fc6d0a2c33a65a43b36fdb2e914c26c0aa9764be3aebc502a1e982fb0' },
    { name: 'encoder.int8.onnx', size: 657_601_518, sha256: 'f79c3fcc149f268b54b7d5754bdc2ba5c47c16b1fc70d15728a56f6efbf60ca5' },
  ],
}

/**
 * Cohere Transcribe 2.0 Nano (Apache-2.0), int8 ONNX for sherpa-onnx. It hears finished speech again
 * and corrects it (ADR 0307). This export also runs on arm64, where the one it derives from wrote garbage.
 */
export const CORRECTION_MODEL: DictationModel = {
  name: 'cohere-transcribe-2.0-nano-int8',
  label: 'Cohere Transcribe 2.0 Nano',
  url: 'https://huggingface.co/MerriWit/sherpa-onnx-cohere-transcribe-2.0-nano-int8-android/resolve/8c220d855c79aeeab664f04d56c0ad803c4d4521/',
  files: [
    { name: 'tokens.txt', size: 207_432, sha256: '21ab6cd6f8e45f78021764f2e904e66434ff3a82508463a7f0a218eada320899' },
    { name: 'decoder.onnx', size: 451_734, sha256: '8a06b5a608fefb47ad60c8d7e9371dbae1b4d4fa76b747b5b900e24aac676db6' },
    { name: 'encoder.onnx', size: 2_434_985, sha256: 'c4ef6ee9a3f15c99b3ee709de848e1336fc1cc4d64480ab2edae7abecf9bf76c' },
    { name: 'decoder.onnx.data', size: 180_408_320, sha256: 'c5dbd23efecabbb828ccdedecb9da6d466f8057f4533dbde5c9635010f7deab4' },
    { name: 'encoder.onnx.data', size: 371_791_872, sha256: '3598ea22525ec29c7a4f59b13833fd98c68efb9df9cb84702de1c848307ddece' },
  ],
}

/** Qwen3-ASR 0.6B (Apache-2.0), int8 ONNX by the sherpa-onnx maintainer. Knows more languages than Cohere. */
export const QWEN_CORRECTION_MODEL: DictationModel = {
  name: 'qwen3-asr-0.6b-int8',
  label: 'Qwen3-ASR 0.6B',
  url: 'https://huggingface.co/csukuangfj2/sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25/resolve/68818b2313fe77bd06f6a7c5068ff3ef59d02b8a/',
  files: [
    { name: 'tokenizer/merges.txt', size: 1_671_853, sha256: '8831e4f1a044471340f7c0a83d7bd71306a5b867e95fd870f74d0c5308a904d5' },
    { name: 'tokenizer/vocab.json', size: 2_776_833, sha256: 'ca10d7e9fb3ed18575dd1e277a2579c16d108e32f27439684afa0e10b1440910' },
    { name: 'tokenizer/tokenizer_config.json', size: 12_487, sha256: '4942d005604266809309cabc9f4e9cb89ce855d59b14681fdc0e1cc62ea26c4c' },
    { name: 'conv_frontend.onnx', size: 44_148_281, sha256: 'd22dc4423e0940e49884e903d2ea2f7e5567c14fc1aed97e4e26d6b8f208ef9e' },
    { name: 'encoder.int8.onnx', size: 182_491_662, sha256: '60748d3e6744a57c9c91e1b17424a6c2990567e8adceb0783940c03ed98fa9d9' },
    { name: 'decoder.int8.onnx', size: 755_914_231, sha256: '4f6885be5959ae26af3089d38ee7972c5fafbeeb1cf8d5e76eab6d8b61ca5771' },
  ],
}

/** The live model in full precision: a GPU runs the int8 version slower than a CPU does (ADR 0308). */
export const GPU_DICTATION_MODEL: DictationModel = {
  name: 'nemotron-3.5-asr-streaming-0.6b-320ms-cuda',
  label: 'Nemotron 3.5 ASR Streaming 0.6B (GPU)',
  url: 'https://huggingface.co/csukuangfj2/sherpa-onnx-nemotron-3.5-asr-streaming-0.6b-320ms-2026-06-11/resolve/9fafa57a2ba5f3bab0823274b7543fb353e53ffd/',
  files: [
    { name: 'tokens.txt', size: 131_440, sha256: '729cc103155bafa785f9cd45746cd41cabe97eab7182fc04d594129587958f8a' },
    { name: 'joiner.onnx', size: 37_824_291, sha256: 'a6bd74c0a31cbde0da0368c1e29d171752108c7ad1231630e079a7d97ceee6f0' },
    { name: 'decoder.onnx', size: 59_764_944, sha256: 'f9c59ee6fa130bc2ba349dbcbba7c74a4a960a98d4196295ba4e8e5d6bde6b68' },
    { name: 'encoder.onnx', size: 42_247_580, sha256: '93efa4bdad4a3ca47d171f22e31c5828fc86cad30b08b4af999f25122fd65925' },
    { name: 'encoder.data', size: 2_454_405_120, sha256: '7584f85df76bc9ae6fbdfa53aa8d97b07a842525d1c501d536d77fd9e4f57ac7' },
  ],
  async prepare(directory) {
    const encoder = path.join(directory, 'encoder.onnx')
    await fs.writeFile(encoder, replaceDepthwiseConvolutions(await fs.readFile(encoder), 4))
  },
}

/** The ONNX Runtime version inside sherpa-onnx-node 2.0.4, built for CUDA 13, and the NVIDIA libraries it opens. */
export const GPU_RUNTIME: DictationModel = {
  name: 'onnxruntime-1.28.2-cuda13',
  label: 'ONNX Runtime 1.28.2, CUDA 13, cuDNN 9',
  url: 'https://files.pythonhosted.org/packages/',
  files: [
    { name: 'onnxruntime.zip', url: 'https://github.com/csukuangfj/onnxruntime-libs/releases/download/v1.28.2/onnxruntime-linux-x64-gpu_cuda13-1.28.2-patched.zip', size: 240_884_030, sha256: 'da0c23641091fdeef7d7f78551008e188741051e936ed0495011202f0268ab8b' },
    { name: 'cuda-runtime.zip', url: '88/50/3e587a53bc63b696945a9d40b61c30d4bf96d811883fd84f0b745a3981ce/nvidia_cuda_runtime-13.5.76-py3-none-manylinux2014_x86_64.manylinux_2_17_x86_64.whl', size: 2_510_506, sha256: '9b23c3a1cfd00e47ab730c5f74c5ae75521feb803bf4e65b7870e8b6bbff5f13' },
    { name: 'curand.zip', url: 'ba/87/2019ee052c035e2e7d41bfd2c9eee424972b547113d6f2583d5ffb52dd95/nvidia_curand-10.4.5.76-py3-none-manylinux_2_27_x86_64.whl', size: 77_289_393, sha256: '7a1dc0a6779b2a2f16822b420f36b2c6b1e67efb9f498af913cd21a8acfda16b' },
    { name: 'cublas.zip', url: '04/00/2e4c5fea10635a4c722f5d6e6b854ab6846ece521c0f78c6fe873a84e937/nvidia_cublas-13.11.0.59-py3-none-manylinux1_x86_64.manylinux_2_5_x86_64.whl', size: 401_110_711, sha256: 'f174229685d908a1c98313d1ac6c9acb7e5072d6c8c3830c237deb8ea3789ad8' },
    { name: 'cudnn.zip', url: 'b7/93/026d80a7faa58a6df3e2fbefb68f8951362d62d91ef9a7f2cea3d586612f/nvidia_cudnn_cu13-9.29.0.40-py3-none-manylinux_2_27_x86_64.whl', size: 498_414_755, sha256: '281e8733cf5fa4b43c062d39b4286a053567ac21f786de87a7c1794bd5e92c82' },
  ],
  async prepare(directory) {
    for (const archive of await fs.readdir(directory)) {
      await extractZipFiles(path.join(directory, archive), directory, /^lib(onnxruntime(_providers_(shared|cuda))?\.so|(cudart|curand|cublas|cublasLt|cudnn\w*)\.so\.\d+)$/)
      await fs.rm(path.join(directory, archive))
    }
  },
}

export const downloadSize = (model: DictationModel) => model.files.reduce((sum, file) => sum + file.size, 0)
export const dictationModelInstalled = (directory: string, model: DictationModel) => existsSync(path.join(directory, model.name))

/** The final folder appears only after every file matches its hash. */
export async function downloadDictationModel(directory: string, onPercent: (percent: number) => void, model: DictationModel): Promise<void> {
  const target = path.join(directory, model.name), partial = `${target}.partial`
  const total = downloadSize(model)
  let received = 0
  // ponytail: an interrupted download starts over; add Range requests if that becomes a complaint.
  await fs.rm(partial, { recursive: true, force: true })
  await fs.mkdir(partial, { recursive: true, mode: 0o700 })
  try {
    for (const file of model.files) {
      const response = await fetch(new URL(file.url ?? file.name, model.url))
      if (!response.ok || !response.body) throw new Error(`${file.name}: HTTP ${response.status}`)
      const hash = createHash('sha256'), destination = path.join(partial, file.name)
      await fs.mkdir(path.dirname(destination), { recursive: true, mode: 0o700 })
      await pipeline(response.body, async function* (source: AsyncIterable<Uint8Array>) {
        for await (const chunk of source) {
          hash.update(chunk)
          received += chunk.length
          onPercent(Math.min(99, Math.floor(received / total * 100)))
          yield chunk
        }
      }, createWriteStream(destination))
      if (hash.digest('hex') !== file.sha256) throw new Error(`${file.name}: checksum mismatch`)
    }
    await model.prepare?.(partial)
    await fs.rename(partial, target)
  } catch (error) {
    await fs.rm(partial, { recursive: true, force: true })
    throw error
  }
}
