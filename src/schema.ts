import type { db } from "@21id/app/server";

export type Db = Pick<typeof db, "query" | "batch" | "migrate">;

/** Times are epoch milliseconds. */
export const MIGRATIONS = [
  {
    id: "001_init",
    sql: [
      `CREATE TABLE students (
        login TEXT PRIMARY KEY,
        campus TEXT, coalition TEXT, wave TEXT, pool TEXT, status TEXT,
        level INTEGER, xp INTEGER, prp INTEGER, crp INTEGER, coins INTEGER, xp3m INTEGER,
        last_xp_at INTEGER, seen_at INTEGER, coalition_at INTEGER,
        step INTEGER NOT NULL DEFAULT 0,
        next_at INTEGER NOT NULL DEFAULT 0,
        synced_at INTEGER,
        pass INTEGER NOT NULL DEFAULT 0
      )`,
      "CREATE INDEX students_due ON students (next_at)",
      `CREATE TABLE projects (
        id INTEGER PRIMARY KEY, title TEXT NOT NULL, type TEXT, description TEXT,
        xp INTEGER, hours INTEGER, detail_at INTEGER
      )`,
      `CREATE TABLE student_projects (
        login TEXT NOT NULL, project_id INTEGER NOT NULL, status TEXT NOT NULL,
        percentage INTEGER, completed_at INTEGER,
        PRIMARY KEY (login, project_id)
      ) WITHOUT ROWID`,
      "CREATE INDEX student_projects_project ON student_projects (project_id, status)",
      `CREATE TABLE marks (
        login TEXT NOT NULL, project_id INTEGER NOT NULL, kind TEXT NOT NULL,
        created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
        PRIMARY KEY (login, project_id, kind)
      ) WITHOUT ROWID`,
      "CREATE INDEX marks_project ON marks (project_id, kind)",
      "CREATE TABLE alerts (login TEXT PRIMARY KEY) WITHOUT ROWID",
      `CREATE TABLE alerts_sent (
        login TEXT NOT NULL, source TEXT NOT NULL, at INTEGER NOT NULL,
        PRIMARY KEY (login, source)
      ) WITHOUT ROWID`,
      "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID",
    ],
  },
];

export async function getMeta<T>(db: Db, key: string): Promise<T | null> {
  const { rows } = await db.query<{ value: string }>("SELECT value FROM meta WHERE key = ?", [key]);
  return rows[0] ? (JSON.parse(rows[0].value) as T) : null;
}

export const metaStatement = (key: string, value: unknown) => ({
  sql: "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
  params: [key, JSON.stringify(value)],
});

export const setMeta = async (db: Db, key: string, value: unknown) => {
  const { sql, params } = metaStatement(key, value);
  await db.query(sql, params);
};

/** Students who left the school are hidden everywhere; `s` is the students table. */
export const VISIBLE = "COALESCE(s.status, '') NOT IN ('EXPELLED', 'BLOCKED')";

/** Forgets students and everything that hangs on them. `where` selects from `students`. */
export function forgetStudents(where: string, params: (string | number)[]) {
  const logins = `SELECT login FROM students WHERE ${where}`;
  return [
    ...["student_projects", "marks", "alerts", "alerts_sent", "students"].map((table) => ({
      sql: `DELETE FROM ${table} WHERE login IN (${logins})`,
      params,
    })),
  ];
}
