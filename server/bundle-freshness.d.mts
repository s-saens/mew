export interface BundledEntry { source: string, bundle: string, inputs: string }
export const BUNDLES: { host: BundledEntry, serve: BundledEntry, sharedMcp: BundledEntry }
export function currentScript(entry: BundledEntry, dir?: string): string
