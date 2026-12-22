// SQLite 카탈로그/데이터 스키마 부트스트랩 + 컬럼 타입 매핑.
// 모든 DDL은 멱등(IF NOT EXISTS)이며, 프로세스당 1회만 실행하고 closePool() 시 초기화된다.
import { installRepositorySync, prepareRepositoryWrites, reconcileRepository } from './repositorySync.ts'
import { exec, execRawSqlite, getSqlite, onPoolClose, setTransactionPublisher, withTransaction } from './pool.ts'
import { migrateFromPostgresIfNeeded } from './migrateFromPostgres.ts'

export const COLUMN_TYPES = ['text', 'page', 'number', 'checkbox', 'date', 'select', 'multi_select'] as const
export type ColumnType = (typeof COLUMN_TYPES)[number]

export function isColumnType(v: unknown): v is ColumnType {
  return typeof v === 'string' && (COLUMN_TYPES as readonly string[]).includes(v)
}

// 외부 Postgres 테이블의 udt_name을 Mew 컬럼 타입으로 매핑한다.
export function mapPgType(udtName: string): ColumnType {
  switch (udtName) {
    case 'int2': case 'int4': case 'int8': case 'float4': case 'float8': case 'numeric':
      return 'number'
    case 'bool':
      return 'checkbox'
    case 'date':
      return 'date'
    default:
      return 'text'
  }
}

let ready: Promise<void> | null = null

onPoolClose(() => {
  ready = null
  setTransactionPublisher(undefined)
})

export async function ensureCatalog(target?: string, writing = false): Promise<void> {
  if (!ready) {
    ready = bootstrap().catch((err) => {
      ready = null
      throw err
    })
  }
  await ready
  if (process.env.MEW_DB_REPOSITORY !== '0') {
    await withTransaction(async () => reconcileRepository(getSqlite(), target, writing))
  }
}

const SQLITE_SCHEMA_DDL = `
  CREATE TABLE IF NOT EXISTS mew_databases (
    id TEXT PRIMARY KEY,
    project TEXT NOT NULL,
    title TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('managed', 'external')),
    phys_schema TEXT NOT NULL,
    phys_table TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    created_by TEXT,
    owner_path TEXT,
    workspace_root TEXT,
    file_root TEXT,
    trashed_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_mew_databases_project ON mew_databases (project);
  CREATE INDEX IF NOT EXISTS idx_mew_databases_ws_project ON mew_databases (workspace_root, project);

  CREATE TABLE IF NOT EXISTS mew_columns (
    id TEXT PRIMARY KEY,
    database_id TEXT NOT NULL REFERENCES mew_databases(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    pg_name TEXT NOT NULL,
    type TEXT NOT NULL,
    options TEXT NOT NULL DEFAULT '[]',
    option_colors TEXT NOT NULL DEFAULT '{}',
    position INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE INDEX IF NOT EXISTS idx_mew_columns_db_order ON mew_columns (database_id, position, created_at);

  CREATE TABLE IF NOT EXISTS mew_rows (
    database_id TEXT NOT NULL REFERENCES mew_databases(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    pos REAL NOT NULL DEFAULT 0,
    primary_value TEXT NOT NULL CHECK (trim(primary_value) <> ''),
    cells TEXT NOT NULL DEFAULT '{}',
    PRIMARY KEY (database_id, id),
    UNIQUE (database_id, primary_value)
  );
  CREATE INDEX IF NOT EXISTS idx_mew_rows_db_pos ON mew_rows (database_id, pos, id);

  CREATE TABLE IF NOT EXISTS mew_row_pages (
    database_id TEXT NOT NULL REFERENCES mew_databases(id) ON DELETE CASCADE,
    row_id TEXT NOT NULL,
    path TEXT NOT NULL,
    baseline TEXT NOT NULL DEFAULT '{}',
    PRIMARY KEY (database_id, row_id)
  );
  CREATE INDEX IF NOT EXISTS idx_mew_row_pages_path ON mew_row_pages (path);
  CREATE INDEX IF NOT EXISTS idx_mew_row_pages_db_path ON mew_row_pages (database_id, path);

  CREATE TABLE IF NOT EXISTS mew_database_references (
    database_id TEXT NOT NULL REFERENCES mew_databases(id) ON DELETE CASCADE,
    project TEXT NOT NULL,
    path TEXT NOT NULL,
    line INTEGER NOT NULL CHECK (line > 0),
    occurrence INTEGER NOT NULL CHECK (occurrence >= 0),
    workspace_root TEXT,
    PRIMARY KEY (database_id, project, path, occurrence)
  );
  CREATE INDEX IF NOT EXISTS idx_mew_db_refs_doc ON mew_database_references (project, path);

  CREATE TABLE IF NOT EXISTS mew_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`

async function bootstrap(): Promise<void> {
  execRawSqlite(SQLITE_SCHEMA_DDL)
  const columns = await exec<{ name: string }>('PRAGMA table_info(mew_databases)')
  if (!columns.rows.some((column) => column.name === 'trashed_at')) {
    execRawSqlite('ALTER TABLE mew_databases ADD COLUMN trashed_at TEXT')
  }
  await migrateFromPostgresIfNeeded()
  installRepositorySync(getSqlite())
  if (process.env.MEW_DB_REPOSITORY !== '0') {
    setTransactionPublisher(prepareRepositoryWrites)
  }
}
