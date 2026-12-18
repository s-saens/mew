import type { FileVersion } from './file-version.ts'

export type PublicShareMode = 'view' | 'edit'
export type PublicShareSetting = 'off' | PublicShareMode
export type PublicShareType = 'f' | 'd'

export interface PublicShare {
  id: string
  type: PublicShareType
  path: string
  mode: PublicShareMode
  /** Host-relative public address: `/{projectId}/{path}`, or the legacy capability path when the workspace has no project ID. */
  url: string
}

export interface PublicShareInfo {
  name: string
  type: PublicShareType
  mode: PublicShareMode
}

export interface PublicShareFile {
  name: string
  path: string
  content: string
  version: FileVersion
  /** Opaque change token for embedded database snapshots. */
  databaseRevision?: string
}

/** Metadata for a path-addressed public page. Paths are relative to the published project root. */
export interface PublicPageInfo extends PublicShareInfo {
  path: string
  /** Representative document opened for a published page folder. */
  entry: string | null
}

export interface PublicPageFile extends PublicShareFile {
  editable: boolean
}
