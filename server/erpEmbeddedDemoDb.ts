import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { DatabaseSync as NodeDatabaseSync } from 'node:sqlite';
import type mysql from 'mysql2/promise';

type DatabaseSyncCtor = new (location: string) => NodeDatabaseSync;

let cachedSqliteCtor: DatabaseSyncCtor | null | undefined;

function loadDatabaseSyncCtor(): DatabaseSyncCtor | null {
  if (cachedSqliteCtor !== undefined) return cachedSqliteCtor;
  try {
    const req =
      typeof require === 'function'
        ? require
        : createRequire(path.resolve(process.cwd(), 'package.json'));
    const mod = req('node:sqlite') as { DatabaseSync?: DatabaseSyncCtor };
    cachedSqliteCtor = typeof mod?.DatabaseSync === 'function' ? mod.DatabaseSync : null;
  } catch {
    cachedSqliteCtor = null;
  }
  return cachedSqliteCtor;
}

export function isEmbeddedSqliteSupported(): boolean {
  return loadDatabaseSyncCtor() !== null;
}

const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(process.cwd(), 'data');
const DEMO_MODE_STATE_PATH = path.join(DATA_DIR, 'erp-demo-mode.json');
const DEMO_SQLITE_PATH = path.join(DATA_DIR, 'erp_nara_demo.sqlite');
const DEMO_SEED_SQL_PATH = path.resolve(process.cwd(), 'scripts', 'erp_demo_seed.sql');
export const EMBEDDED_DEMO_DB_NAME = 'erp_nara_demo';

interface DemoModeState {
  enabled: boolean;
  updatedAt: string;
  updatedBy?: string;
}

let cachedState: DemoModeState | null = null;
let cachedDb: NodeDatabaseSync | null = null;

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function readDemoModeState(): DemoModeState {
  if (cachedState) return cachedState;

  if (fs.existsSync(DEMO_MODE_STATE_PATH)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(DEMO_MODE_STATE_PATH, 'utf8')) as Partial<DemoModeState>;
      if (typeof parsed.enabled === 'boolean') {
        cachedState = {
          enabled: parsed.enabled,
          updatedAt: parsed.updatedAt || new Date().toISOString(),
          updatedBy: parsed.updatedBy,
        };
        return cachedState;
      }
    } catch {
      // Fallback to default below if corrupted
    }
  }

  // Default aktif jika file state belum ada dan runtime mendukung node:sqlite (Node 22+),
  // agar demo langsung jalan tanpa bridge/server eksternal. Pada Node 20 (cPanel), otomatis nonaktif (gunakan ERP Live).
  const envDefault = String(process.env.ERP_EMBEDDED_DEMO ?? 'true').trim().toLowerCase();
  const defaultEnabled =
    isEmbeddedSqliteSupported() &&
    envDefault !== 'false' &&
    envDefault !== '0' &&
    fs.existsSync(DEMO_SEED_SQL_PATH);
  cachedState = {
    enabled: defaultEnabled,
    updatedAt: new Date().toISOString(),
    updatedBy: 'system_default',
  };
  return cachedState;
}

function persistDemoModeState(state: DemoModeState): void {
  ensureDataDir();
  const tmpPath = `${DEMO_MODE_STATE_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, DEMO_MODE_STATE_PATH);
  cachedState = state;
}

export function isEmbeddedDemoModeActive(): boolean {
  if (!isEmbeddedSqliteSupported()) return false;
  return readDemoModeState().enabled;
}

export function getEmbeddedDemoStatusInfo(): {
  enabled: boolean;
  dbExists: boolean;
  dbPath: string;
  seedExists: boolean;
  updatedAt?: string;
  updatedBy?: string;
  dbSizeKB?: number;
} {
  const state = readDemoModeState();
  const dbExists = fs.existsSync(DEMO_SQLITE_PATH);
  let dbSizeKB: number | undefined;
  if (dbExists) {
    try {
      dbSizeKB = Math.round(fs.statSync(DEMO_SQLITE_PATH).size / 1024);
    } catch {
      dbSizeKB = undefined;
    }
  }
  return {
    enabled: state.enabled,
    dbExists,
    dbPath: DEMO_SQLITE_PATH,
    seedExists: fs.existsSync(DEMO_SEED_SQL_PATH),
    updatedAt: state.updatedAt,
    updatedBy: state.updatedBy,
    dbSizeKB,
  };
}

export function closeEmbeddedDemoDb(): void {
  if (cachedDb) {
    try {
      cachedDb.close();
    } catch {
      // Ignore close error
    }
    cachedDb = null;
  }
}

export function setEmbeddedDemoMode(enabled: boolean, updatedBy?: string) {
  const nextState: DemoModeState = {
    enabled: Boolean(enabled),
    updatedAt: new Date().toISOString(),
    updatedBy,
  };
  if (!nextState.enabled) {
    closeEmbeddedDemoDb();
  }
  persistDemoModeState(nextState);
  if (nextState.enabled) {
    // Eagerly ensure embedded SQLite DB is initialized and ready
    getOrCreateDemoDb();
  }
  return getEmbeddedDemoStatusInfo();
}

export function deleteEmbeddedDemoDb(updatedBy?: string) {
  closeEmbeddedDemoDb();
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const target = `${DEMO_SQLITE_PATH}${suffix}`;
    if (fs.existsSync(target)) {
      try {
        fs.unlinkSync(target);
      } catch {
        // Ignore cleanup errors
      }
    }
  }
  persistDemoModeState({
    enabled: false,
    updatedAt: new Date().toISOString(),
    updatedBy,
  });
  return getEmbeddedDemoStatusInfo();
}

export function rebuildEmbeddedDemoDb(updatedBy?: string) {
  closeEmbeddedDemoDb();
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const target = `${DEMO_SQLITE_PATH}${suffix}`;
    if (fs.existsSync(target)) {
      fs.unlinkSync(target);
    }
  }
  persistDemoModeState({
    enabled: true,
    updatedAt: new Date().toISOString(),
    updatedBy,
  });
  getOrCreateDemoDb();
  return getEmbeddedDemoStatusInfo();
}

function getJakartaDateParts(now = new Date()): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  ymd: string;
  ymdhms: string;
} {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
  const year = Number(parts.year || now.getFullYear());
  const month = Number(parts.month || now.getMonth() + 1);
  const day = Number(parts.day || now.getDate());
  const hour = Number(parts.hour === '24' ? '0' : parts.hour || '0');
  const minute = Number(parts.minute || '0');
  const second = Number(parts.second || '0');
  const pad = (n: number) => String(n).padStart(2, '0');
  const ymd = `${year}-${pad(month)}-${pad(day)}`;
  const ymdhms = `${ymd} ${pad(hour)}:${pad(minute)}:${pad(second)}`;
  return { year, month, day, hour, minute, second, ymd, ymdhms };
}

function parseSqlDate(val: unknown): { y: number; m: number; d: number; hh: number; mm: number; ss: number } | null {
  if (val == null) return null;
  const s = String(val).trim();
  if (!s || s === '0000-00-00' || s.startsWith('0000-00-00')) return null;
  const m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (y === 0 || mo === 0 || d === 0) return null;
    return {
      y,
      m: mo,
      d,
      hh: Number(m[4] || 0),
      mm: Number(m[5] || 0),
      ss: Number(m[6] || 0),
    };
  }
  const dt = new Date(s);
  if (Number.isNaN(dt.getTime())) return null;
  return {
    y: dt.getUTCFullYear(),
    m: dt.getUTCMonth() + 1,
    d: dt.getUTCDate(),
    hh: dt.getUTCHours(),
    mm: dt.getUTCMinutes(),
    ss: dt.getUTCSeconds(),
  };
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const FULL_MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function registerMysqlUdfs(db: NodeDatabaseSync): void {
  const pad2 = (n: number) => String(n).padStart(2, '0');

  db.function('DATABASE', () => EMBEDDED_DEMO_DB_NAME);
  db.function('CURDATE', () => getJakartaDateParts().ymd);
  db.function('NOW', () => getJakartaDateParts().ymdhms);

  db.function('LEFT', (s: unknown, n: unknown) => {
    if (s == null || n == null) return null;
    const len = Math.max(0, Number(n) || 0);
    return String(s).slice(0, len);
  });

  db.function('RIGHT', (s: unknown, n: unknown) => {
    if (s == null || n == null) return null;
    const len = Math.max(0, Number(n) || 0);
    const str = String(s);
    return len === 0 ? '' : str.slice(-len);
  });

  db.function('CONCAT', { varargs: true }, (...args: unknown[]) => {
    if (args.some((a) => a == null)) return null;
    return args.map((a) => String(a)).join('');
  });

  db.function('CONCAT_WS', { varargs: true }, (sep: unknown, ...args: unknown[]) => {
    if (sep == null) return null;
    return args
      .filter((a) => a != null)
      .map((a) => String(a))
      .join(String(sep));
  });

  db.function('DATE_FORMAT', (val: unknown, fmt: unknown) => {
    if (val == null || fmt == null) return null;
    const p = parseSqlDate(val);
    if (!p) return null;
    return String(fmt)
      .replace(/%Y/g, String(p.y).padStart(4, '0'))
      .replace(/%y/g, String(p.y).slice(-2))
      .replace(/%m/g, pad2(p.m))
      .replace(/%c/g, String(p.m))
      .replace(/%d/g, pad2(p.d))
      .replace(/%e/g, String(p.d))
      .replace(/%H/g, pad2(p.hh))
      .replace(/%i/g, pad2(p.mm))
      .replace(/%s/g, pad2(p.ss))
      .replace(/%b/g, SHORT_MONTHS[p.m - 1] || '')
      .replace(/%M/g, FULL_MONTHS[p.m - 1] || '');
  });

  db.function('DATEDIFF', (d1: unknown, d2: unknown) => {
    const p1 = parseSqlDate(d1);
    const p2 = parseSqlDate(d2);
    if (!p1 || !p2) return null;
    const t1 = Date.UTC(p1.y, p1.m - 1, p1.d);
    const t2 = Date.UTC(p2.y, p2.m - 1, p2.d);
    return Math.round((t1 - t2) / 86_400_000);
  });

  db.function('YEAR', (d: unknown) => {
    const p = parseSqlDate(d);
    return p ? p.y : null;
  });

  db.function('MONTH', (d: unknown) => {
    const p = parseSqlDate(d);
    return p ? p.m : null;
  });

  db.function('DAY', (d: unknown) => {
    const p = parseSqlDate(d);
    return p ? p.d : null;
  });

  db.function('IF', (cond: unknown, a: unknown, b: unknown) => {
    const truthy = typeof cond === 'number' ? cond !== 0 : Boolean(cond);
    return (truthy ? a : b) as string | number | null;
  });

  db.function('GREATEST', { varargs: true }, (...args: unknown[]) => {
    if (args.length === 0 || args.some((a) => a == null)) return null;
    const allNum = args.every((a) => typeof a === 'number' || (typeof a === 'string' && a.trim() !== '' && !Number.isNaN(Number(a))));
    if (allNum) {
      return Math.max(...args.map((a) => Number(a)));
    }
    return args.map((a) => String(a)).sort().pop() ?? null;
  });

  db.function('LEAST', { varargs: true }, (...args: unknown[]) => {
    if (args.length === 0 || args.some((a) => a == null)) return null;
    const allNum = args.every((a) => typeof a === 'number' || (typeof a === 'string' && a.trim() !== '' && !Number.isNaN(Number(a))));
    if (allNum) {
      return Math.min(...args.map((a) => Number(a)));
    }
    return args.map((a) => String(a)).sort()[0] ?? null;
  });

  db.function('SUBSTRING_INDEX', (str: unknown, delim: unknown, count: unknown) => {
    if (str == null || delim == null || count == null) return null;
    const s = String(str);
    const d = String(delim);
    const c = Number(count) || 0;
    if (!d || c === 0) return '';
    const parts = s.split(d);
    if (c > 0) {
      return parts.slice(0, c).join(d);
    }
    return parts.slice(c).join(d);
  });

  db.function('DATE_ADD_DAYS', (d: unknown, days: unknown) => {
    const p = parseSqlDate(d);
    if (!p || days == null) return null;
    const dt = new Date(Date.UTC(p.y, p.m - 1, p.d + (Number(days) || 0)));
    return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
  });

  db.function('DATE_ADD_MONTHS', (d: unknown, months: unknown) => {
    const p = parseSqlDate(d);
    if (!p || months == null) return null;
    const dt = new Date(Date.UTC(p.y, p.m - 1 + (Number(months) || 0), p.d));
    return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
  });

  db.function('LPAD', (s: unknown, len: unknown, pad: unknown) => {
    if (s == null || len == null || pad == null) return null;
    const targetLen = Math.max(0, Number(len) || 0);
    return String(s).padStart(targetLen, String(pad) || ' ').slice(0, targetLen);
  });

  db.function('RPAD', (s: unknown, len: unknown, pad: unknown) => {
    if (s == null || len == null || pad == null) return null;
    const targetLen = Math.max(0, Number(len) || 0);
    return String(s).padEnd(targetLen, String(pad) || ' ').slice(0, targetLen);
  });

  db.function('FIND_IN_SET', (needle: unknown, haystack: unknown) => {
    if (needle == null || haystack == null) return null;
    const items = String(haystack).split(',');
    const idx = items.indexOf(String(needle));
    return idx >= 0 ? idx + 1 : 0;
  });

  db.function('regexp', (pattern: unknown, value: unknown) => {
    if (pattern == null || value == null) return 0;
    try {
      return new RegExp(String(pattern), 'i').test(String(value)) ? 1 : 0;
    } catch {
      return 0;
    }
  });
}

function convertMysqlSeedToSqliteStatements(rawSql: string): string[] {
  // Split SQL script into statements while respecting single-quoted string literals
  const statements: string[] = [];
  let current = '';
  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;

  for (let i = 0; i < rawSql.length; i++) {
    const ch = rawSql[i];
    const next = rawSql[i + 1];

    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
        current += '\n';
      }
      continue;
    }

    if (!inSingle && !inDouble && ch === '-' && next === '-') {
      inLineComment = true;
      i++;
      continue;
    }

    if (inSingle) {
      if (ch === '\\' && next === "'") {
        // MySQL escaped quote \' -> SQLite ''
        current += "''";
        i++;
        continue;
      }
      if (ch === "'" && next === "'") {
        current += "''";
        i++;
        continue;
      }
      if (ch === "'") {
        inSingle = false;
      }
      current += ch;
      continue;
    }

    if (inDouble) {
      if (ch === '"') {
        inDouble = false;
      }
      current += ch;
      continue;
    }

    if (ch === "'") {
      inSingle = true;
      current += ch;
      continue;
    }

    if (ch === '"') {
      inDouble = true;
      current += ch;
      continue;
    }

    if (ch === ';') {
      const trimmed = current.trim();
      if (trimmed) statements.push(trimmed);
      current = '';
      continue;
    }

    current += ch;
  }

  const tail = current.trim();
  if (tail) statements.push(tail);

  const sqliteStmts: string[] = [];
  for (let stmt of statements) {
    // Skip MySQL session/database preamble statements
    if (/^(SET\s+|CREATE\s+DATABASE\s+|USE\s+)/i.test(stmt)) {
      continue;
    }

    if (/^CREATE\s+OR\s+REPLACE\s+VIEW\s+/i.test(stmt)) {
      const viewNameMatch = stmt.match(/^CREATE\s+OR\s+REPLACE\s+VIEW\s+(`?[A-Za-z0-9_]+`?)/i);
      if (viewNameMatch) {
        sqliteStmts.push(`DROP VIEW IF EXISTS ${viewNameMatch[1]}`);
      }
      stmt = stmt.replace(/^CREATE\s+OR\s+REPLACE\s+VIEW\s+/i, 'CREATE VIEW ');
      // Normalize MySQL double-quoted string literals inside views (e.g. = "P")
      stmt = stmt.replace(/=\s*"([^"]*)"/g, "= '$1'");
      sqliteStmts.push(stmt);
      continue;
    }

    if (/^CREATE\s+TABLE\s+/i.test(stmt)) {
      // Convert MySQL DDL constructs to SQLite-compatible DDL
      stmt = stmt
        .replace(/\)\s*ENGINE\s*=\s*[A-Za-z0-9_]+[^;]*$/i, ')')
        .replace(/\bINT\s+NOT\s+NULL\s+AUTO_INCREMENT\s+PRIMARY\s+KEY\b/gi, 'INTEGER PRIMARY KEY AUTOINCREMENT')
        .replace(/\bBIGINT\s+NOT\s+NULL\s+AUTO_INCREMENT\s+PRIMARY\s+KEY\b/gi, 'INTEGER PRIMARY KEY AUTOINCREMENT')
        .replace(/\bAUTO_INCREMENT\b/gi, '')
        .replace(/\bUNSIGNED\b/gi, '')
        .replace(/\bDEFAULT\s+"([^"]*)"/gi, "DEFAULT '$1'")
        // Strip inline MySQL KEY / INDEX definitions (keep PRIMARY KEY, UNIQUE, FOREIGN KEY)
        .replace(/^\s*(?:KEY|INDEX)\s+`?[^`\s(]+`?\s*\([^)]+\)\s*,?\s*$/gim, '')
        // Clean trailing comma before closing paren
        .replace(/,(\s*\))$/m, '$1');
      sqliteStmts.push(stmt);
      continue;
    }

    sqliteStmts.push(stmt);
  }

  return sqliteStmts;
}

function rebuildInfoSchemaMetadata(db: NodeDatabaseSync): void {
  db.exec(`
    DROP TABLE IF EXISTS _erp_info_schema_tables;
    CREATE TABLE _erp_info_schema_tables (
      TABLE_SCHEMA TEXT NOT NULL,
      TABLE_NAME TEXT NOT NULL,
      TABLE_TYPE TEXT NOT NULL,
      TABLE_ROWS INTEGER NOT NULL DEFAULT 0
    );
    DROP TABLE IF EXISTS _erp_info_schema_columns;
    CREATE TABLE _erp_info_schema_columns (
      TABLE_SCHEMA TEXT NOT NULL,
      TABLE_NAME TEXT NOT NULL,
      COLUMN_NAME TEXT NOT NULL,
      ORDINAL_POSITION INTEGER NOT NULL,
      DATA_TYPE TEXT NOT NULL,
      COLUMN_TYPE TEXT NOT NULL,
      IS_NULLABLE TEXT NOT NULL,
      COLUMN_KEY TEXT NOT NULL,
      COLUMN_DEFAULT TEXT,
      EXTRA TEXT NOT NULL
    );
  `);

  const objects = db
    .prepare(
      `SELECT name, type FROM sqlite_master
       WHERE type IN ('table', 'view')
         AND name NOT LIKE 'sqlite_%'
         AND name NOT LIKE '_erp_info_schema_%'
       ORDER BY name`
    )
    .all() as Array<{ name: string; type: string }>;

  const insertTbl = db.prepare(
    `INSERT INTO _erp_info_schema_tables (TABLE_SCHEMA, TABLE_NAME, TABLE_TYPE, TABLE_ROWS) VALUES (?, ?, ?, ?)`
  );
  const insertCol = db.prepare(
    `INSERT INTO _erp_info_schema_columns (TABLE_SCHEMA, TABLE_NAME, COLUMN_NAME, ORDINAL_POSITION, DATA_TYPE, COLUMN_TYPE, IS_NULLABLE, COLUMN_KEY, COLUMN_DEFAULT, EXTRA) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  for (const obj of objects) {
    let rowCount = 0;
    if (obj.type === 'table') {
      try {
        const cnt = db.prepare(`SELECT COUNT(*) AS c FROM "${obj.name}"`).get() as { c?: number } | undefined;
        rowCount = Number(cnt?.c || 0);
      } catch {
        rowCount = 0;
      }
    }
    insertTbl.run(
      EMBEDDED_DEMO_DB_NAME,
      obj.name,
      obj.type === 'view' ? 'VIEW' : 'BASE TABLE',
      rowCount
    );

    const cols = db.prepare(`PRAGMA table_info("${obj.name}")`).all() as Array<{
      cid: number;
      name: string;
      type: string;
      notnull: number;
      dflt_value: string | null;
      pk: number;
    }>;
    for (const c of cols) {
      const rawType = String(c.type || 'TEXT');
      const dataType = rawType.split('(')[0].trim().toLowerCase() || 'text';
      insertCol.run(
        EMBEDDED_DEMO_DB_NAME,
        obj.name,
        c.name,
        Number(c.cid) + 1,
        dataType,
        rawType.toLowerCase(),
        c.notnull ? 'NO' : 'YES',
        c.pk ? 'PRI' : '',
        c.dflt_value ?? null,
        ''
      );
    }
  }
}

function getOrCreateDemoDb(): NodeDatabaseSync {
  if (cachedDb) return cachedDb;

  const SqliteCtor = loadDatabaseSyncCtor();
  if (!SqliteCtor) {
    throw new Error(
      'Mode Demo SQLite lokal memerlukan Node.js 22+. Pada server Node.js 20 (cPanel), gunakan koneksi ERP Live (MySQL Bridge / Accurate Online).'
    );
  }

  ensureDataDir();
  if (!fs.existsSync(DEMO_SEED_SQL_PATH)) {
    throw new Error('File skrip data dummy scripts/erp_demo_seed.sql tidak ditemukan.');
  }

  let needsSeed = !fs.existsSync(DEMO_SQLITE_PATH);
  if (!needsSeed) {
    try {
      const dbStat = fs.statSync(DEMO_SQLITE_PATH);
      const seedStat = fs.statSync(DEMO_SEED_SQL_PATH);
      if (dbStat.size < 4096 || seedStat.mtimeMs > dbStat.mtimeMs) {
        needsSeed = true;
      }
    } catch {
      needsSeed = true;
    }
  }

  if (needsSeed && fs.existsSync(DEMO_SQLITE_PATH)) {
    for (const suffix of ['', '-wal', '-shm', '-journal']) {
      const target = `${DEMO_SQLITE_PATH}${suffix}`;
      if (fs.existsSync(target)) {
        try {
          fs.unlinkSync(target);
        } catch {
          // ignore
        }
      }
    }
  }

  const db = new SqliteCtor(DEMO_SQLITE_PATH);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
  registerMysqlUdfs(db);

  if (needsSeed) {
    const rawSql = fs.readFileSync(DEMO_SEED_SQL_PATH, 'utf8');
    const statements = convertMysqlSeedToSqliteStatements(rawSql);
    db.exec('PRAGMA foreign_keys = OFF; BEGIN TRANSACTION;');
    try {
      for (const stmt of statements) {
        db.exec(stmt);
      }
      rebuildInfoSchemaMetadata(db);
      db.exec('COMMIT;');
    } catch (err) {
      try {
        db.exec('ROLLBACK;');
      } catch {
        // ignore rollback error
      }
      db.close();
      throw new Error(
        `Gagal membangun database demo lokal dari scripts/erp_demo_seed.sql: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }
  } else {
    // Verify metadata table exists
    const metaCheck = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='_erp_info_schema_tables'")
      .get();
    if (!metaCheck) {
      rebuildInfoSchemaMetadata(db);
    }
  }

  cachedDb = db;
  return db;
}

function normalizeSqlAndParams(
  rawSql: string,
  rawParams: unknown[] = []
): { sql: string; params: Array<string | number | null | Uint8Array> } {
  let sql = rawSql.trim();

  // Rewrite INFORMATION_SCHEMA references to our local metadata tables
  sql = sql.replace(/\bINFORMATION_SCHEMA\.TABLES\b/gi, '_erp_info_schema_tables');
  sql = sql.replace(/\bINFORMATION_SCHEMA\.COLUMNS\b/gi, '_erp_info_schema_columns');

  // Rewrite MySQL CAST target types for SQLite
  sql = sql.replace(/\bAS\s+CHAR(?:\s*\(\s*\d+\s*\))?\b/gi, 'AS TEXT');
  sql = sql.replace(/\bAS\s+(?:UNSIGNED|SIGNED)(?:\s+INTEGER)?\b/gi, 'AS INTEGER');
  sql = sql.replace(/\bAS\s+DECIMAL\s*\([^)]+\)/gi, 'AS REAL');

  // Rewrite DATE_ADD / DATE_SUB with INTERVAL N DAY / MONTH
  sql = sql.replace(
    /\bDATE_ADD\s*\(\s*([^,]+?)\s*,\s*INTERVAL\s+(-?\d+)\s+DAY\s*\)/gi,
    'DATE_ADD_DAYS($1, $2)'
  );
  sql = sql.replace(
    /\bDATE_SUB\s*\(\s*([^,]+?)\s*,\s*INTERVAL\s+(-?\d+)\s+DAY\s*\)/gi,
    'DATE_ADD_DAYS($1, -($2))'
  );
  sql = sql.replace(
    /\bDATE_ADD\s*\(\s*([^,]+?)\s*,\s*INTERVAL\s+(-?\d+)\s+MONTH\s*\)/gi,
    'DATE_ADD_MONTHS($1, $2)'
  );
  sql = sql.replace(
    /\bDATE_SUB\s*\(\s*([^,]+?)\s*,\s*INTERVAL\s+(-?\d+)\s+MONTH\s*\)/gi,
    'DATE_ADD_MONTHS($1, -($2))'
  );

  // Rewrite MySQL GROUP_CONCAT(expr ORDER BY ... SEPARATOR 'sep') -> SQLite GROUP_CONCAT(expr, 'sep' ORDER BY ...)
  sql = sql.replace(
    /\bGROUP_CONCAT\s*\(\s*([\s\S]*?)\s+ORDER\s+BY\s+([\s\S]*?)\s+SEPARATOR\s+('[^']*')\s*\)/gi,
    'GROUP_CONCAT($1, $3 ORDER BY $2)'
  );
  sql = sql.replace(
    /\bGROUP_CONCAT\s*\(\s*([\s\S]*?)\s+SEPARATOR\s+('[^']*')\s*\)/gi,
    'GROUP_CONCAT($1, $2)'
  );

  // Rewrite MySQL SHOW / BINARY keywords if present
  sql = sql.replace(/\bBINARY\s+/g, '');

  // Expand array params (MySQL2 supports `IN (?)` with array values)
  const flatParams: Array<string | number | null | Uint8Array> = [];
  if (rawParams.length > 0) {
    let paramIdx = 0;
    let outSql = '';
    let inSingle = false;
    for (let i = 0; i < sql.length; i++) {
      const ch = sql[i];
      if (ch === "'" && sql[i - 1] !== '\\') {
        inSingle = !inSingle;
        outSql += ch;
        continue;
      }
      if (!inSingle && ch === '?' && paramIdx < rawParams.length) {
        const val = rawParams[paramIdx++];
        if (Array.isArray(val)) {
          if (val.length === 0) {
            outSql += 'NULL';
          } else {
            outSql += val.map(() => '?').join(', ');
            for (const item of val) {
              flatParams.push(coerceParam(item));
            }
          }
        } else {
          outSql += '?';
          flatParams.push(coerceParam(val));
        }
        continue;
      }
      outSql += ch;
    }
    sql = outSql;
  }

  return { sql, params: flatParams };
}

function coerceParam(val: unknown): string | number | null | Uint8Array {
  if (val == null) return null;
  if (typeof val === 'boolean') return val ? 1 : 0;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (val instanceof Date) return val.toISOString().slice(0, 19).replace('T', ' ');
  if (val instanceof Uint8Array) return val;
  return String(val);
}

function toPlainRows(rows: unknown[]): Record<string, unknown>[] {
  return rows.map((r) => (r && typeof r === 'object' ? { ...(r as Record<string, unknown>) } : {}));
}

export function getEmbeddedDemoConnection(): mysql.PoolConnection {
  const db = getOrCreateDemoDb();

  const shim = {
    async query(sqlInput: string | { sql: string; values?: unknown[] }, valuesInput?: unknown[]) {
      const rawSql = typeof sqlInput === 'string' ? sqlInput : sqlInput.sql;
      const rawParams = Array.isArray(valuesInput)
        ? valuesInput
        : typeof sqlInput === 'object' && Array.isArray(sqlInput.values)
          ? sqlInput.values
          : [];

      const trimmed = rawSql.trim();

      // Safely ignore MySQL session directives
      if (/^SET\s+SESSION\b/i.test(trimmed)) {
        return [[], []];
      }

      // SHOW TABLES [LIKE ...]
      if (/^SHOW\s+TABLES\b/i.test(trimmed)) {
        const rows = db
          .prepare(
            `SELECT name AS Tables_in_${EMBEDDED_DEMO_DB_NAME}
             FROM sqlite_master
             WHERE type IN ('table', 'view')
               AND name NOT LIKE 'sqlite_%'
               AND name NOT LIKE '_erp_info_schema_%'
             ORDER BY name ASC`
          )
          .all();
        return [toPlainRows(rows), []];
      }

      // SHOW COLUMNS FROM `table`
      const showColsMatch = trimmed.match(/^SHOW\s+(?:FULL\s+)?COLUMNS\s+FROM\s+`?([A-Za-z0-9_]+)`?/i);
      if (showColsMatch) {
        const tbl = showColsMatch[1];
        const exists = db
          .prepare(
            `SELECT name FROM sqlite_master WHERE type IN ('table', 'view') AND LOWER(name) = LOWER(?) LIMIT 1`
          )
          .get(tbl) as { name?: string } | undefined;
        if (!exists?.name) {
          const err = new Error(`Table '${EMBEDDED_DEMO_DB_NAME}.${tbl}' doesn't exist`) as Error & { code?: string };
          err.code = 'ER_NO_SUCH_TABLE';
          throw err;
        }
        const cols = db.prepare(`PRAGMA table_info("${exists.name}")`).all() as Array<{
          name: string;
          type: string;
          notnull: number;
          dflt_value: string | null;
          pk: number;
        }>;
        const formatted = cols.map((c) => ({
          Field: c.name,
          Type: String(c.type || 'text').toLowerCase(),
          Null: c.notnull ? 'NO' : 'YES',
          Key: c.pk ? 'PRI' : '',
          Default: c.dflt_value ?? null,
          Extra: '',
        }));
        return [formatted, []];
      }

      const { sql, params } = normalizeSqlAndParams(trimmed, rawParams);
      const stmt = db.prepare(sql);
      const rows = stmt.all(...params);
      return [toPlainRows(rows), []];
    },
    release() {
      // No-op for shared in-process SQLite connection
    },
  };

  return shim as unknown as mysql.PoolConnection;
}
