import type { FileVersion } from './file-version.ts'

export type PublicShareMode = 'view' | 'edit'
export type PublicShareSetting = 'off' | PublicShareMode
export type PublicShareType = 'f' | 'd'

export interface PublicShare {
  id: string
  type: PublicShareType
  path: string
  mode: PublicShareMode
  /** Host-relative public address: `/{name or code}`, or the legacy capability path for records without a short code. */
  url: string
  /** Random 8-character address. */
  code: string | null
  /** Owner-chosen address name that replaces the code in `url`. */
  name: string | null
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

/** Metadata for an addressed public page. Paths are relative to the addressed publication. */
export interface PublicPageInfo extends PublicShareInfo {
  path: string
  /** Representative document opened for a published page folder. */
  entry: string | null
}

export interface PublicPageFile extends PublicShareFile {
  editable: boolean
}
