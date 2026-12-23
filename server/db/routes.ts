// /db REST 라우트 — 데이터베이스 뷰의 생성/조회/편집. 변경은 전부 인증 사용자만(마운트 시 requireAuthenticated).
// 실제 오케스트레이션은 databaseService가 하고, 여기서는 요청 파싱 + 프로젝트 스코프 + 에러 → HTTP 매핑만 한다.
import express from 'express'
import { DEFAULT_PROJECT, WORKSPACE_PROJECT, workspaceContext } from '../paths.ts'
import { authOf } from '../reqAuth.ts'
import { canReadUnboundDatabase, canUse, unrestrictedFiles } from '../access-policy.ts'
import { DbNotConfiguredError } from './pool.ts'
import { InvalidIdentifierError } from './identifiers.ts'
import type { ColumnType } from './schema.ts'
import * as svc from './databaseService.ts'
import { capturePageMutations } from './page-mutations.ts'
import { RowPageError } from './rowPages.ts'
import { documentPageTarget } from '../../shared/document-pages.ts'
import { catalogParentOf, fileCatalogStatus } from '../fileCatalog.ts'
import { broadcastTree } from '../presence.ts'
import { getDatabaseRow } from './catalog.ts'
import { exec } from './pool.ts'

function notifyDatabaseOwnerTree(project: string, ownerPath: string | null | undefined): void {
  if (project !== DEFAULT_PROJECT || !ownerPath) return
  try {
    const target = documentPageTarget(ownerPath)
    const parents = [...new Set([catalogParentOf(target), ...(target && target !== ownerPath ? [target] : [])])]
    const version = fileCatalogStatus(project).version
    broadcastTree({ type: 'tree', project, version, parents })
  } catch { /* Tree notification must never fail a committed DB change. */ }
}

// 프로젝트명은 클라이언트 detectProject와 동일 규칙 — 네임스페이스를 이 형태로 한정한다.
const PROJECT_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** 요청의 대상 프로젝트 — 쿼리(GET/DELETE) 또는 바디(POST/PATCH), 없으면 docs */
function fileProjectOf(req: express.Request): string {
  for (const value of [req.query.project, req.body?.project]) {
    if (typeof value === 'string' && (value === WORKSPACE_PROJECT || PROJECT_RE.test(value))) return value
  }
  return DEFAULT_PROJECT
}

// The existing catalog stores tables created from the Files tab under "docs".
function projectOf(req: express.Request): string {
  const project = fileProjectOf(req)
  return project === WORKSPACE_PROJECT ? DEFAULT_PROJECT : project
}

function accessOf(req: express.Request, write = false): svc.DatabaseAccessOptions {
  return {
    allowUnboundLegacy: !workspaceContext.getStore()?.explicit || canReadUnboundDatabase(authOf(req), write),
  }
}

/** :id 가 uuid 형태가 아니면 곧장 404 — 잘못된 형식을 Postgres uuid 캐스팅 에러(500)로 흘리지 않는다 */
function requireUuid(res: express.Response, id: string): boolean {
  if (UUID_RE.test(id)) return true
  res.status(404).json({ error: '데이터베이스를 찾을 수 없습니다' })
  return false
}

function handleDbError(res: express.Response, err: unknown) {
  if (err instanceof DbNotConfiguredError) {
    res.status(503).json({ error: 'Postgres 연결 설정(DATABASE_URL)이 없습니다' })
    return
  }
  if (err instanceof svc.DbObjectNotFoundError) {
    res.status(404).json({ error: err.message })
    return
  }
  if (err instanceof svc.DbReadOnlyError) {
    res.status(403).json({ error: err.message })
    return
  }
  if (err instanceof svc.DbValidationError || err instanceof InvalidIdentifierError || err instanceof RowPageError) {
    res.status(400).json({ error: err.message })
    return
  }
  console.error(err)
  res.status(500).json({ error: 'Internal error' })
}

export function createDbRouter(): express.Router {
  const r = express.Router()
  r.use((req, res, next) => {
    const auth = authOf(req)
    const write = !['GET', 'HEAD'].includes(req.method)
    const fileProject = fileProjectOf(req)
    const catalogProject = projectOf(req)
    if (
      !canUse(auth, 'database')
      || !unrestrictedFiles(auth, fileProject, write)
      || (catalogProject !== fileProject && !unrestrictedFiles(auth, catalogProject, write))
    ) {
      res.status(403).json({ error: '파일 접근 권한이 없습니다' }); return
    }
    next()
  })

  r.use((_req, res, next) => capturePageMutations(changes => {
    const send = res.json.bind(res)
    res.json = body => send(changes.length && body && !Array.isArray(body) && typeof body === 'object' ? { ...body, documentPageMutations: changes } : body)
    next()
  }))

  // 목록
  r.get('/', async (req, res) => {
    try {
      res.json(await svc.listDatabases(projectOf(req), accessOf(req)))
    } catch (err) {
      handleDbError(res, err)
    }
  })

  // managed 데이터베이스 생성
  r.post('/', async (req, res) => {
    const { title, ownerPath, table } = req.body as { title?: unknown; ownerPath?: unknown; table?: unknown }
    try {
      const view = await svc.createDatabase(projectOf(req), typeof title === 'string' ? title : '', authOf(req).email,
        typeof ownerPath === 'string' ? ownerPath : undefined, table, fileProjectOf(req))
      notifyDatabaseOwnerTree(projectOf(req), view.ownerPath)
      res.json(view)
    } catch (err) {
      handleDbError(res, err)
    }
  })

  // 기존 테이블을 external(읽기 전용)로 참조
  r.post('/attach', async (req, res) => {
    const { schema, table, title } = req.body as { schema?: unknown; table?: unknown; title?: unknown }
    try {
      if (typeof schema !== 'string' || !schema || typeof table !== 'string' || !table) {
        res.status(400).json({ error: 'schema와 table이 필요합니다' })
        return
      }
      const view = await svc.attachExternal(
        projectOf(req),
        schema,
        table,
        typeof title === 'string' ? title : null,
        authOf(req).email,
        fileProjectOf(req),
      )
      res.json(view)
    } catch (err) {
      handleDbError(res, err)
    }
  })

  // 단일 뷰(컬럼 + 행)
  r.get('/:id', async (req, res) => {
    if (!requireUuid(res, req.params.id)) return
    try {
      res.json(await svc.getView(projectOf(req), req.params.id, req.query.allRows === 'true', accessOf(req)))
    } catch (err) {
      handleDbError(res, err)
    }
  })

  // 제목 변경 (카탈로그 라벨 — managed/external 모두 가능)
  r.patch('/:id', async (req, res) => {
    if (!requireUuid(res, req.params.id)) return
    const { title } = req.body as { title?: unknown }
    try {
      if (typeof title !== 'string') {
        res.status(400).json({ error: 'title이 필요합니다' })
        return
      }
      const project = projectOf(req)
      const access = accessOf(req, true)
      const renamed = await svc.renameDatabase(project, req.params.id, title, access)
      const ownerRow = project === DEFAULT_PROJECT
        ? await getDatabaseRow(exec, project, req.params.id, access.allowUnboundLegacy ?? true).catch(() => null)
        : null
      notifyDatabaseOwnerTree(project, ownerRow?.owner_path)
      res.json(renamed)
    } catch (err) {
      handleDbError(res, err)
    }
  })

  // 휴지통 비우기 (trashed_at IS NOT NULL 인 DB 일괄 영구 삭제)
  r.delete('/trash', async (req, res) => {
    try {
      const result = await svc.emptyDatabaseTrash(projectOf(req), accessOf(req, true))
      res.json({ ok: true, ...result })
    } catch (err) {
      handleDbError(res, err)
    }
  })

  // 데이터베이스 삭제 (managed는 물리 테이블까지, external은 참조만 해제)
  r.delete('/:id', async (req, res) => {
    if (!requireUuid(res, req.params.id)) return
    try {
      const project = projectOf(req)
      const access = accessOf(req, true)
      const existing = project === DEFAULT_PROJECT
        ? await getDatabaseRow(exec, project, req.params.id, access.allowUnboundLegacy ?? true).catch(() => null)
        : null
      await svc.deleteDatabase(project, req.params.id, access)
      notifyDatabaseOwnerTree(project, existing?.owner_path)
      res.json({ ok: true })
    } catch (err) {
      handleDbError(res, err)
    }
  })

  // 행 추가
  r.post('/:id/rows', async (req, res) => {
    if (!requireUuid(res, req.params.id)) return
    const body = req.body as { cells?: unknown } | undefined
    const cells = body?.cells && typeof body.cells === 'object' && !Array.isArray(body.cells)
      ? body.cells as Record<string, unknown>
      : undefined
    try {
      res.json(await svc.insertRow(projectOf(req), req.params.id, { ...accessOf(req, true), ...(cells ? { cells } : {}) }))
    } catch (err) {
      handleDbError(res, err)
    }
  })

  // 셀 값 수정
  r.patch('/:id/rows/:rowId', async (req, res) => {
    if (!requireUuid(res, req.params.id)) return
    const { columnId, value } = req.body as { columnId?: unknown; value?: unknown }
    try {
      if (typeof columnId !== 'string' || !columnId) {
        res.status(400).json({ error: 'columnId가 필요합니다' })
        return
      }
      const saved = await svc.updateCell(projectOf(req), req.params.id, req.params.rowId, columnId, value, accessOf(req, true))
      res.json({ value: saved })
    } catch (err) {
      handleDbError(res, err)
    }
  })

  // 실행 취소용 행 복원 — 지운 행을 같은 id·값·자리·페이지 본문으로 되살린다
  r.post('/:id/rows/restore', async (req, res) => {
    if (!requireUuid(res, req.params.id)) return
    const { row, beforeRowId, pageBody } = req.body as { row?: unknown; beforeRowId?: unknown; pageBody?: unknown }
    try {
      const candidate = row as { id?: unknown; cells?: unknown } | null
      if (!candidate || typeof candidate.id !== 'string' || !candidate.cells || typeof candidate.cells !== 'object' || Array.isArray(candidate.cells)
        || (beforeRowId !== null && typeof beforeRowId !== 'string') || (pageBody !== undefined && typeof pageBody !== 'string')) {
        res.status(400).json({ error: '복원할 행이 올바르지 않습니다' })
        return
      }
      res.json(await svc.restoreRow(projectOf(req), req.params.id, { id: candidate.id, cells: candidate.cells as Record<string, unknown> }, beforeRowId, pageBody, accessOf(req, true)))
    } catch (err) {
      handleDbError(res, err)
    }
  })

  // 행 순서 변경 — beforeRowId 앞으로(null이면 맨 끝)
  r.post('/:id/rows/:rowId/move', async (req, res) => {
    if (!requireUuid(res, req.params.id)) return
    const { beforeRowId } = req.body as { beforeRowId?: unknown }
    try {
      if (beforeRowId !== null && typeof beforeRowId !== 'string') {
        res.status(400).json({ error: 'beforeRowId가 필요합니다' })
        return
      }
      const rowIds = await svc.moveRow(projectOf(req), req.params.id, req.params.rowId, beforeRowId, accessOf(req, true))
      res.json({ rowIds })
    } catch (err) {
      handleDbError(res, err)
    }
  })

  // 행 삭제
  r.delete('/:id/rows/:rowId', async (req, res) => {
    if (!requireUuid(res, req.params.id)) return
    try {
      const deleted = await svc.deleteRow(projectOf(req), req.params.id, req.params.rowId, accessOf(req, true))
      res.json({ ok: true, ...deleted })
    } catch (err) {
      handleDbError(res, err)
    }
  })

  // 컬럼 추가
  r.post('/:id/columns', async (req, res) => {
    if (!requireUuid(res, req.params.id)) return
    const { name, type, options } = req.body as { name?: unknown; type?: unknown; options?: unknown }
    try {
      const col = await svc.addColumn(
        projectOf(req),
        req.params.id,
        typeof name === 'string' ? name : '',
        type as ColumnType,
        options,
        accessOf(req, true),
      )
      res.json(col)
    } catch (err) {
      handleDbError(res, err)
    }
  })

  r.patch('/:id/columns/:columnId/option', async (req, res) => {
    if (!requireUuid(res, req.params.id)) return
    try {
      const { option, ...edit } = req.body ?? {}
      if (typeof option !== 'string' || !option) throw new svc.DbValidationError('선택 항목이 필요합니다')
      res.json(await svc.editColumnOption(projectOf(req), req.params.id, req.params.columnId, option, edit, accessOf(req, true)))
    } catch (error) { handleDbError(res, error) }
  })

  // 컬럼 이름·타입·선택 옵션 변경
  r.patch('/:id/columns/:columnId', async (req, res) => {
    if (!requireUuid(res, req.params.id)) return
    const { name, type, options } = req.body as { name?: unknown; type?: unknown; options?: unknown }
    try {
      if (name === undefined && type === undefined && options === undefined) {
        res.status(400).json({ error: 'name, type 또는 options가 필요합니다' })
        return
      }
      const col = await svc.updateColumn(projectOf(req), req.params.id, req.params.columnId, { name, type, options }, accessOf(req, true))
      res.json(col)
    } catch (err) {
      handleDbError(res, err)
    }
  })

  // 실행 취소용 열 복원 — 정의·모든 행의 값·자리를 되돌리고, 지운 열이면 같은 id로 다시 만든다
  r.post('/:id/columns/restore', async (req, res) => {
    if (!requireUuid(res, req.params.id)) return
    const { column, values, beforeColumnId } = req.body as { column?: unknown; values?: unknown; beforeColumnId?: unknown }
    try {
      const candidate = column as svc.RestoredColumn | null
      if (!candidate || typeof candidate.id !== 'string' || typeof candidate.name !== 'string' || typeof candidate.type !== 'string'
        || !values || typeof values !== 'object' || Array.isArray(values) || (beforeColumnId !== null && typeof beforeColumnId !== 'string')) {
        res.status(400).json({ error: '복원할 열이 올바르지 않습니다' })
        return
      }
      res.json(await svc.restoreColumn(projectOf(req), req.params.id, candidate, values as Record<string, unknown>, beforeColumnId, accessOf(req, true)))
    } catch (err) {
      handleDbError(res, err)
    }
  })

  // 컬럼 순서 변경 — beforeColumnId 앞으로(null이면 맨 끝)
  r.post('/:id/columns/:columnId/move', async (req, res) => {
    if (!requireUuid(res, req.params.id)) return
    const { beforeColumnId } = req.body as { beforeColumnId?: unknown }
    try {
      if (beforeColumnId !== null && typeof beforeColumnId !== 'string') {
        res.status(400).json({ error: 'beforeColumnId가 필요합니다' })
        return
      }
      res.json(await svc.moveColumn(projectOf(req), req.params.id, req.params.columnId, beforeColumnId, accessOf(req, true)))
    } catch (err) {
      handleDbError(res, err)
    }
  })

  // 컬럼 삭제
  r.delete('/:id/columns/:columnId', async (req, res) => {
    if (!requireUuid(res, req.params.id)) return
    try {
      await svc.deleteColumn(projectOf(req), req.params.id, req.params.columnId, accessOf(req, true))
      res.json({ ok: true })
    } catch (err) {
      handleDbError(res, err)
    }
  })

  return r
}
