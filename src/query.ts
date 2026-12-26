/** Reads for the page: the student table, the catalogue and one project. */
import { search } from "./search.ts";
import { getMeta, VISIBLE, type Db } from "./schema.ts";
import {
  CURRENT,
  KINDS,
  NUMBER_FILTERS,
  PAGE_SIZE,
  TEXT_FILTERS,
  type Filters,
  type Kind,
  type StudentRow,
  type StudentsPage,
} from "./shared.ts";

const COLUMN = { login: "s.login", campus: "s.campus", coalition: "s.coalition", wave: "s.wave" };
const marks = (list: readonly unknown[]) => list.map(() => "?").join(",");

export async function students(db: Db, f: Filters): Promise<StudentsPage> {
  const where = [VISIBLE];
  const params: (string | number)[] = [];
  let ranked: string | null = null;
  if (f.q) {
    const all = await db.query<{ logins: string }>("SELECT json_group_array(login) AS logins FROM students");
    ranked = JSON.stringify(search(f.q, JSON.parse(all.rows[0]!.logins) as string[]));
  }
  // The matches are joined once and in their order, so ranking costs no extra lookups.
  const from = ranked ? "json_each(?) r CROSS JOIN students s ON s.login = r.value" : "students s";
  const source = ranked ? [ranked] : [];
  // One JSON parameter per list keeps any number of chosen values within the parameter limit.
  for (const key of TEXT_FILTERS) {
    const values = f.text[key];
    if (!values?.length) continue;
    where.push(`${COLUMN[key]} IN (SELECT value FROM json_each(?))`);
    params.push(JSON.stringify(values));
  }
  for (const key of NUMBER_FILTERS) {
    const [min, max] = f.range[key] ?? [null, null];
    if (min !== null) where.push(`s.${key} >= ?`), params.push(min);
    if (max !== null) where.push(`s.${key} <= ?`), params.push(max);
  }
  const status = f.status.length ? ` AND p.status IN (${marks(f.status)})` : "";
  const has = (project: number[]) => {
    const chosen = project.length ? ` AND p.project_id IN (${marks(project)})` : "";
    where.push(`EXISTS (SELECT 1 FROM student_projects p WHERE p.login = s.login${chosen}${status})`);
    params.push(...project, ...f.status);
  };
  if (f.projects.length && f.match === "all") for (const id of f.projects) has([id]);
  else if (f.projects.length || f.status.length) has(f.projects);

  const condition = where.join(" AND ");
  const count = await db.query<{ n: number }>(`SELECT COUNT(*) AS n FROM ${from} WHERE ${condition}`, [...source, ...params]);
  const total = count.rows[0]!.n;
  const page = Math.min(f.page, Math.max(1, Math.ceil(total / PAGE_SIZE)));

  // While searching, the best match leads unless the student asked for another order.
  const byRank = ranked !== null && f.sort === "xp" && f.desc;
  const column = f.sort in COLUMN ? COLUMN[f.sort as keyof typeof COLUMN] : `s.${f.sort}`;
  const order = byRank
    ? "r.key"
    : `${column} IS NULL, ${column} ${f.desc ? "DESC" : "ASC"}, s.login`;
  const { rows } = await db.query(
    `SELECT s.login, s.campus, s.coalition, s.wave, s.level, s.xp, s.prp, s.crp, s.coins, s.xp3m, s.synced_at AS syncedAt,
       (SELECT json_group_array(json_object('id', p.project_id, 'title', j.title, 'status', p.status))
          FROM student_projects p JOIN projects j ON j.id = p.project_id
          WHERE p.login = s.login AND p.status IN (${marks(CURRENT)})) AS current
     FROM ${from} WHERE ${condition} ORDER BY ${order} LIMIT ${PAGE_SIZE} OFFSET ?`,
    [...CURRENT, ...source, ...params, (page - 1) * PAGE_SIZE],
  );
  return { total, page, rows: rows.map((r) => ({ ...r, current: JSON.parse(r.current) }) as StudentRow) };
}

/** Filter choices, the project list and how fresh the data is. */
export async function overview(db: Db) {
  const [facets, projects, dates, unchecked] = await db.batch([
    {
      sql: TEXT_FILTERS.map(
        (key) =>
          `SELECT '${key}' AS key, json_group_array(v) AS list FROM (SELECT DISTINCT s.${key} AS v FROM students s WHERE s.${key} IS NOT NULL AND ${VISIBLE} ORDER BY v)`,
      ).join(" UNION ALL "),
    },
    { sql: "SELECT json_group_array(json_object('id', id, 'title', title)) AS list FROM (SELECT id, title FROM projects ORDER BY title)" },
    {
      sql: `SELECT MAX(synced_at) AS updatedAt, MIN(synced_at) AS oldestAt, COUNT(synced_at) AS synced, COUNT(*) AS total FROM students`,
    },
    { sql: "SELECT COUNT(*) AS n FROM others WHERE check_at = 0" },
  ]);
  return {
    facets: Object.fromEntries(facets!.rows.map((r) => [r.key, JSON.parse(r.list)])) as Record<(typeof TEXT_FILTERS)[number], string[]>,
    projects: JSON.parse(projects!.rows[0]!.list) as { id: number; title: string }[],
    ...(dates!.rows[0] as { updatedAt: number | null; oldestAt: number | null; synced: number; total: number }),
    /** Listed logins whose profile has not been read yet, so more students may appear. */
    unchecked: unchecked!.rows[0]!.n as number,
    listedAt: await getMeta<number>(db, "listed_at"),
  };
}

export interface Stats {
  campuses: { name: string; students: number }[];
  students: number;
  active: number;
  inProgress: number;
  teammates: number;
  levels: { level: number; n: number }[];
  top: { id: number; title: string; n: number }[];
}

/** The numbers above the table: campus sizes and, for one campus or all, activity, levels and busy projects. */
export async function stats(db: Db, campus: string | null, now: number): Promise<Stats> {
  const here = `${VISIBLE} AND (? IS NULL OR s.campus = ?)`;
  const chosen = [campus, campus];
  const [campuses, totals, inProgress, teammates, levels, top] = await db.batch([
    { sql: `SELECT s.campus AS name, COUNT(*) AS students FROM students s WHERE s.campus IS NOT NULL AND ${VISIBLE} GROUP BY s.campus ORDER BY students DESC, name` },
    { sql: `SELECT COUNT(*) AS students, COALESCE(SUM(s.xp3m > 0), 0) AS active FROM students s WHERE ${here}`, params: chosen },
    {
      sql: `SELECT COUNT(*) AS n FROM student_projects p JOIN students s ON s.login = p.login WHERE p.status IN (${marks(CURRENT)}) AND ${here}`,
      params: [...CURRENT, ...chosen],
    },
    {
      sql: `SELECT COUNT(*) AS n FROM marks m JOIN students s ON s.login = m.login WHERE m.kind = 'teammate' AND m.expires_at > ? AND ${here}`,
      params: [now, ...chosen],
    },
    { sql: `SELECT s.level, COUNT(*) AS n FROM students s WHERE s.level IS NOT NULL AND ${here} GROUP BY s.level ORDER BY s.level`, params: chosen },
    {
      sql: `SELECT j.id, j.title, COUNT(*) AS n FROM student_projects p JOIN students s ON s.login = p.login JOIN projects j ON j.id = p.project_id
            WHERE p.status IN (${marks(CURRENT)}) AND ${here} GROUP BY j.id ORDER BY n DESC, j.title LIMIT 5`,
      params: [...CURRENT, ...chosen],
    },
  ]);
  return {
    campuses: campuses!.rows as { name: string; students: number }[],
    ...(totals!.rows[0] as { students: number; active: number }),
    inProgress: inProgress!.rows[0]!.n as number,
    teammates: teammates!.rows[0]!.n as number,
    levels: levels!.rows as { level: number; n: number }[],
    top: top!.rows as { id: number; title: string; n: number }[],
  };
}

export interface Person {
  level: number | null;
  coalition: string | null;
  campus: string | null;
}

const PEOPLE_PER_PROJECT = 12;

/** Students on the projects `me` is doing now; those looking for a teammate come first. */
export interface Matches {
  projects: { id: number; title: string; status: string; total: number; people: (Person & { login: string; status: string; marks: Kind[] })[] }[];
}

export async function matches(db: Db, me: string, now: number): Promise<Matches> {
  const mine = await db.query<{ id: number; title: string; status: string }>(
    `SELECT j.id, j.title, p.status FROM student_projects p JOIN projects j ON j.id = p.project_id
     WHERE p.login = ? AND p.status IN (${marks(CURRENT)}) ORDER BY j.title`,
    [me, ...CURRENT],
  );
  if (!mine.rows.length) return { projects: [] };
  const found = await db.batch(
    mine.rows.map(({ id }) => ({
      sql: `SELECT s.login, s.level, s.coalition, s.campus, p.status, COUNT(*) OVER () AS total,
              (SELECT group_concat(m.kind) FROM marks m WHERE m.login = s.login AND m.project_id = p.project_id AND m.expires_at > ?) AS marked
            FROM student_projects p JOIN students s ON s.login = p.login
            WHERE p.project_id = ? AND s.login <> ? AND ${VISIBLE}
              AND (p.status IN (${marks(CURRENT)}) OR EXISTS (SELECT 1 FROM marks m WHERE m.login = s.login AND m.project_id = p.project_id AND m.expires_at > ?))
            ORDER BY marked IS NULL, s.campus IS NOT (SELECT campus FROM students WHERE login = ?), s.xp3m DESC, s.login
            LIMIT ${PEOPLE_PER_PROJECT}`,
      params: [now, id, me, ...CURRENT, now, me],
    })),
  );
  return {
    projects: mine.rows.map((project, i) => ({
      ...project,
      total: (found[i]!.rows[0]?.total ?? 0) as number,
      people: found[i]!.rows.map(({ total, marked, ...person }) => ({
        ...(person as unknown as Person & { login: string; status: string }),
        marks: (marked ? String(marked).split(",") : []) as Kind[],
      })),
    })),
  };
}

export type CatalogueItem = { id: number; title: string; type: string | null; xp: number | null; now: number; finished: number; mine: string | null } & Record<Kind, number>;

/** The catalogue with how many students are doing, have done and have marked each project. */
export async function catalogue(db: Db, now: number, me = "") {
  const { rows } = await db.query<{ list: string }>(
    `SELECT json_group_array(json_object('id', id, 'title', title, 'type', type, 'xp', xp, 'now', doing, 'finished', finished,
        'teammate', teammate, 'reviewer', reviewer, 'can_review', can_review, 'mine', mine)) AS list
     FROM (
       SELECT j.id, j.title, j.type, j.xp,
         (SELECT status FROM student_projects WHERE login = ? AND project_id = j.id) AS mine,
         COALESCE(p.doing, 0) AS doing, COALESCE(p.finished, 0) AS finished,
         ${KINDS.map((k) => `COALESCE(m.${k}, 0) AS ${k}`).join(", ")}
       FROM projects j
       LEFT JOIN (SELECT project_id, SUM(sp.status IN (${marks(CURRENT)})) AS doing, SUM(sp.status = 'ACCEPTED') AS finished
                  FROM student_projects sp JOIN students s USING (login) WHERE ${VISIBLE} GROUP BY project_id) p ON p.project_id = j.id
       LEFT JOIN (SELECT project_id, ${KINDS.map((k) => `SUM(kind = '${k}') AS ${k}`).join(", ")}
                  FROM marks JOIN students s USING (login) WHERE expires_at > ? AND ${VISIBLE} GROUP BY project_id) m ON m.project_id = j.id
       ORDER BY doing DESC, j.title
     )`,
    [me, ...CURRENT, now],
  );
  return JSON.parse(rows[0]!.list) as CatalogueItem[];
}

const LIST_LIMIT = 500;

export interface ProjectData {
  people: Record<string, Person>;
  project: { id: number; title: string; type: string | null; description: string | null; xp: number | null; hours: number | null };
  now: { total: number; rows: { login: string; status: string }[] };
  finished: { total: number; rows: { login: string; percentage: number | null }[] };
  marks: { login: string; kind: Kind; expiresAt: number }[];
  myStatus: string | null;
}

export async function project(db: Db, id: number, me: string, now: number): Promise<ProjectData | null> {
  const [info, doing, finished, marked, mine] = await db.batch([
    { sql: "SELECT id, title, type, description, xp, hours FROM projects WHERE id = ?", params: [id] },
    {
      sql: `SELECT s.login, p.status, COUNT(*) OVER () AS total FROM student_projects p JOIN students s ON s.login = p.login
            WHERE p.project_id = ? AND p.status IN (${marks(CURRENT)}) AND ${VISIBLE} ORDER BY s.login LIMIT ${LIST_LIMIT}`,
      params: [id, ...CURRENT],
    },
    {
      sql: `SELECT s.login, p.percentage, p.completed_at AS completedAt, COUNT(*) OVER () AS total
            FROM student_projects p JOIN students s ON s.login = p.login
            WHERE p.project_id = ? AND p.status = 'ACCEPTED' AND ${VISIBLE} ORDER BY p.completed_at DESC, s.login LIMIT ${LIST_LIMIT}`,
      params: [id],
    },
    {
      sql: `SELECT m.login, m.kind, m.expires_at AS expiresAt FROM marks m JOIN students s ON s.login = m.login
            WHERE m.project_id = ? AND m.expires_at > ? AND ${VISIBLE} ORDER BY m.created_at DESC LIMIT ${LIST_LIMIT}`,
      params: [id, now],
    },
    { sql: "SELECT status FROM student_projects WHERE login = ? AND project_id = ?", params: [me, id] },
  ]);
  if (!info!.rows[0]) return null;
  // What the cards show about each listed student, once per login.
  const logins = [...new Set([...doing!.rows, ...finished!.rows, ...marked!.rows].map((r) => r.login as string))];
  const people = await db.query<Person & { login: string }>(
    "SELECT login, level, coalition, campus FROM students WHERE login IN (SELECT value FROM json_each(?))",
    [JSON.stringify(logins)],
  );
  return {
    people: Object.fromEntries(people.rows.map(({ login, ...p }) => [login, p])) as Record<string, Person>,
    project: info!.rows[0] as { id: number; title: string; type: string | null; description: string | null; xp: number | null; hours: number | null },
    now: { total: (doing!.rows[0]?.total ?? 0) as number, rows: doing!.rows.map(({ total, ...r }) => r) as ProjectData["now"]["rows"] },
    finished: { total: (finished!.rows[0]?.total ?? 0) as number, rows: finished!.rows.map(({ total, ...r }) => r) as ProjectData["finished"]["rows"] },
    marks: marked!.rows as { login: string; kind: Kind; expiresAt: number }[],
    myStatus: (mine!.rows[0]?.status as string | undefined) ?? null,
  };
}
