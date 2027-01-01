import { execFile } from 'node:child_process'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import express from 'express'
import { DICTATION_CORRECTIONS, type DictationCorrection, type DictationSettings, type DictationStatus } from '../shared/dictation.ts'
import { DATA_DIR, readJsonFile, writeFileAtomic } from './dataDir.ts'
import {
  CORRECTION_MODEL, DICTATION_MODEL, dictationModelInstalled, downloadDictationModel, downloadSize, GPU_DICTATION_MODEL, GPU_RUNTIME,
  QWEN_CORRECTION_MODEL, type DictationModel,
} from './dictation-model.ts'
import { requireFeature, requireRole } from './reqAuth.ts'

// The choices in Settings > Speech recognition, the downloads they need, and how they start the
// recognition process (ADR 0308). `server/dictation.ts` runs that process.

/** Each loaded model holds about 1 GB, so smaller machines keep the live text as it is unless told otherwise. */
const CORRECTION_MEMORY = 6e9
/** CUDA 13 needs this driver, and cuDNN 9 for it a Turing card or newer. */
const MINIMUM_DRIVER = 580, MINIMUM_COMPUTE = 7.5

/** Checked before any download: platforms without a prebuilt runtime, such as Termux, never fetch a model. */
export function dictationRuntimeInstalled(): boolean {
  const platform = process.platform === 'win32' ? 'win' : process.platform
  try { createRequire(import.meta.url).resolve(`sherpa-onnx-${platform}-${process.arch}`); return true } catch { return false }
}

type Gpu = Pick<DictationStatus['gpu'], 'name' | 'problem'>

export async function findGpu(): Promise<Gpu> {
  if (process.platform !== 'linux' || process.arch !== 'x64') return { name: null, problem: 'platform' }
  // WSL keeps the tool in a folder that a service's PATH may lack.
  for (const command of ['nvidia-smi', '/usr/lib/wsl/lib/nvidia-smi']) {
    const result = await promisify(execFile)(command, ['--query-gpu=name,driver_version,compute_cap', '--format=csv,noheader'], { timeout: 5000 }).catch(() => null)
    const [name, driver, compute] = result?.stdout.split('\n')[0].split(', ') ?? []
    if (compute) return { name, problem: parseFloat(driver) >= MINIMUM_DRIVER && parseFloat(compute) >= MINIMUM_COMPUTE ? null : 'old' }
  }
  return { name: null, problem: 'missing' }
}

export interface DictationPlan { args: string[]; env: Record<string, string>; gpu: boolean }
export type DictationSetup = ReturnType<typeof createDictationSetup>

export function createDictationSetup({
  directory = path.join(DATA_DIR, 'models'),
  file = path.join(DATA_DIR, 'dictation-settings.json'),
  models = { live: DICTATION_MODEL, gpuRuntime: GPU_RUNTIME, gpuLive: GPU_DICTATION_MODEL, 'cohere-nano': CORRECTION_MODEL, 'qwen3-asr': QWEN_CORRECTION_MODEL },
  correction: defaultCorrection = os.totalmem() >= CORRECTION_MEMORY ? 'cohere-nano' : 'off',
  gpu: detect = findGpu,
}: {
  directory?: string
  file?: string
  models?: Record<'live' | 'gpuRuntime' | 'gpuLive' | Exclude<DictationCorrection, 'off'>, DictationModel>
  correction?: DictationCorrection
  gpu?: () => Promise<Gpu>
} = {}) {
  const downloads = new Map<DictationModel, { promise: Promise<void>; percent: number; listeners: Set<(percent: number) => void> }>()
  const failed = new Set<DictationModel>()
  const gpuModels = [models.gpuRuntime, models.gpuLive]
  let gpuFailed = false, saved: DictationSettings | undefined

  function settings(): DictationSettings {
    if (saved) return saved
    let stored: Partial<DictationSettings> | null = null
    try { stored = readJsonFile(file) } catch (error) { console.error('[mew:dictation] Settings could not be read:', error) }
    return saved = {
      correction: DICTATION_CORRECTIONS.find(value => value === stored?.correction) ?? defaultCorrection,
      device: stored?.device === 'gpu' ? 'gpu' : 'cpu',
    }
  }
  const installed = (model: DictationModel) => dictationModelInstalled(directory, model)
  // The CPU model is always needed, because it takes over when the GPU fails.
  const needed = ({ correction, device }: DictationSettings) => [models.live, ...device === 'gpu' ? gpuModels : [], ...correction === 'off' ? [] : [models[correction]]]

  /** Simultaneous requests share one download. */
  function install(model: DictationModel, onPercent?: (percent: number) => void): Promise<void> {
    let download = downloads.get(model)
    if (!download) {
      const listeners = new Set<(percent: number) => void>()
      failed.delete(model)
      download = {
        listeners, percent: 0,
        promise: downloadDictationModel(directory, percent => {
          const current = downloads.get(model)
          if (!current || percent === current.percent) return
          current.percent = percent
          for (const listener of listeners) listener(percent)
        }, model).catch(error => { failed.add(model); throw error }).finally(() => downloads.delete(model)),
      }
      downloads.set(model, download)
    }
    if (onPercent) download.listeners.add(onPercent)
    return download.promise
  }

  /** A failed download waits for the next recording or the user's retry. */
  function installMissing() {
    for (const model of needed(settings())) {
      if (!installed(model) && !downloads.has(model)) void install(model).catch(error => console.error(`[mew:dictation] ${model.label} download failed:`, error))
    }
  }

  return {
    ready: () => installed(models.live),
    installLive: (onPercent: (percent: number) => void) => install(models.live, onPercent),
    installMissing,
    reportGpuFailure() { gpuFailed = true },

    /** How to start the recognition process with what is installed by now. */
    plan(): DictationPlan {
      const { correction, device } = settings(), gpu = device === 'gpu' && !gpuFailed && gpuModels.every(installed)
      const folder = (model: DictationModel) => path.join(directory, model.name), runtime = folder(models.gpuRuntime)
      return {
        gpu,
        args: [folder(gpu ? models.gpuLive : models.live), correction === 'off' ? '' : folder(models[correction]), gpu ? 'cuda' : 'cpu', correction],
        // The npm package brings a CPU-only ONNX Runtime. The same version with CUDA takes its place.
        env: gpu ? { LD_PRELOAD: path.join(runtime, 'libonnxruntime.so'), LD_LIBRARY_PATH: `${runtime}:/usr/lib/wsl/lib` } : {},
      }
    },

    async status(): Promise<DictationStatus> {
      const gpu = await detect(), current = settings()
      return {
        supported: dictationRuntimeInstalled(), settings: current,
        downloads: needed(current).map(model => ({
          label: model.label, bytes: downloadSize(model),
          state: installed(model) ? 'installed' : downloads.get(model)?.percent ?? (failed.has(model) ? 'failed' : 'missing'),
        })),
        gpu: { ...gpu, bytes: gpuModels.filter(model => !installed(model)).reduce((sum, model) => sum + downloadSize(model), 0), failed: gpuFailed },
      }
    },

    /** Saving the same settings again retries what failed. */
    async save(next: DictationSettings) {
      if (next.device === 'gpu' && (await detect()).problem) throw new Error('This GPU cannot be used')
      writeFileAtomic(file, JSON.stringify(next))
      saved = next
      gpuFailed = false
      installMissing()
    },
  }
}

export const dictationSetup = createDictationSetup()

export function createDictationSettingsRouter(setup = dictationSetup) {
  const router = express.Router()
  router.use(requireFeature('agent'))
  router.get('/', async (_req, res) => { res.json(await setup.status()) })
  router.put('/', requireRole('owner'), async (req, res) => {
    const { correction, device } = req.body ?? {}
    if (!DICTATION_CORRECTIONS.includes(correction) || !['cpu', 'gpu'].includes(device)) { res.status(400).json({ error: 'Invalid settings' }); return }
    if (!dictationRuntimeInstalled()) { res.status(409).json({ error: 'Unsupported platform' }); return }
    try { await setup.save({ correction, device }) }
    catch (error) { res.status(409).json({ error: error instanceof Error ? error.message : String(error) }); return }
    res.json(await setup.status())
  })
  return router
}
