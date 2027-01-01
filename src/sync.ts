/**
 * Scheduled sync. Each run is short and works on a queue kept in the database, one School 21
 * request at a time, so that a stopped run continues at the request it did not finish.
 *
 * Only core students are stored (`students`). A campus list does not say who studies what, so
 * every listed login is noted in `others` until its profile is read; non-core ones stay there,
 * as a bare login, and are looked at again monthly.
 */
import { CURRENT, STATUSES } from "./shared.ts";
import { forgetStudents, getMeta, metaStatement, setMeta, type Db } from "./schema.ts";

export type School = (method: string, params?: Record<string, unknown>) => Promise<any>;
interface SyncDeps {
  db: Db;
  school: School;
  /** Campus short names to follow. */
  campuses: string[];
  now?: () => number;
  sleep?: (ms: number) => Promise<unknown>;
  /** How long one run may take; the platform stops it after 60 s. */
  budgetMs?: number;
}
interface SyncResult {
  requests: number;
  students: number;
  stopped?: "budget" | "backoff" | "unavailable" | "no_grant" | "quota_exceeded";
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** One request a second per app is the platform limit. */
const PACE_MS = 1050;
const PAGE = 1000;
const LIST_EVERY = 12 * HOUR;
const GRAPH_EVERY = DAY;
const DETAIL_EVERY = 30 * DAY;
const COALITION_EVERY = 7 * DAY;
export const ACTIVE_EVERY = 12 * HOUR;
const IDLE_EVERY = 3 * DAY;
/** Core students who are not active: on leave, expelled, graduated. */
export const RARE_EVERY = 7 * DAY;
/** How often a login that was not a core student is looked at again. */
export const RECHECK_EVERY = 30 * DAY;
const CORE = "Core program";
const XP_WINDOW = 90 * DAY;
/** How long student data is kept, refused to everyone, after the right to read it is lost. */
export const GRANT_GRACE = 7 * DAY;

class Stop extends Error {
  constructor(readonly reason: NonNullable<SyncResult["stopped"]>) {
    super(reason);
  }
}
class Missing extends Error {}

interface Listing {
  pass: number;
  campuses: { id: string; name: string }[];
  index: number;
  offset: number;
  seen: number;
  /** A campus answered with an empty list: nobody may be taken for gone in this pass. */
  empty?: boolean;
}

const int = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? Math.round(value) : null);
const text = (value: unknown) => (typeof value === "string" && value ? value : null);
const time = (value: unknown) => {
  const ms = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isNaN(ms) ? null : ms;
};

/** The part of `/v1/graph` that is read; `code` names a project until a student's list gives its title. */
interface Graph {
  nodes?: { items?: { code?: string; entityType?: string; entityId?: number }[] }[];
}

export function graphProjects(graph: unknown): { id: number; title: string }[] {
  const found = new Map<number, string>();
  for (const node of (graph as Graph | null)?.nodes ?? [])
    for (const item of node.items ?? []) {
      const title = text(item.code);
      if (item.entityType?.toUpperCase() === "PROJECT" && item.entityId && title) found.set(item.entityId, title);
    }
  return [...found].map(([id, title]) => ({ id, title }));
}

/** School 21 calls a campus "21 Samarkand"; it is kept and shown by its city. */
const city = (name: string) => name.replace(/^21\s+/, "");

export async function sync(deps: SyncDeps): Promise<SyncResult> {
  const { db, school, campuses } = deps;
  const followed = new Set(campuses.map((c) => city(c).toLowerCase()));
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? Bun.sleep;
  const deadline = now() + (deps.budgetMs ?? 45_000);
  const result: SyncResult = { requests: 0, students: 0 };

  let lost = await getMeta<number>(db, "grant_lost_at");
  if (lost && now() - lost >= GRANT_GRACE && (await getMeta<number>(db, "purged_at")) !== lost) {
    await db.batch([
      ...forgetStudents("1", []),
      { sql: "DELETE FROM others", params: [] },
      { sql: "DELETE FROM meta WHERE key IN ('listing', 'listed_at')", params: [] },
      metaStatement("purged_at", lost),
    ]);
  }

  const until = await getMeta<number>(db, "backoff_until");
  if (until && now() < until) return { ...result, stopped: "backoff" };
  let strikes = (await getMeta<number>(db, "strikes")) ?? 0;
  let last = -Infinity;
  let failures = 0;

  /** A failure of an `optional` read says nothing about the health of School 21. */
  async function call(method: string, params?: Record<string, unknown>, optional = false): Promise<any> {
    for (let attempt = 0; ; attempt++) {
      const wait = Math.max(0, last + PACE_MS - now());
      // Leave room for the request itself.
      if (now() + wait + 5000 > deadline) throw new Stop("budget");
      if (wait) await sleep(wait);
      last = now();
      result.requests++;
      try {
        const answer = await school(method, params);
        failures = 0;
        if (strikes) await setMeta(db, "strikes", (strikes = 0));
        return answer;
      } catch (error: any) {
        if (error?.status === 429) {
          const retry = Number(error.retryAfter) || 1;
          // The shared per-second limit clears at once; anything else makes us back off.
          if (retry <= 2 && attempt === 0) {
            await sleep(retry * 1000);
            continue;
          }
          strikes++;
          const pause = Math.max(retry * 1000, Math.min(30_000 * 2 ** (strikes - 1), HOUR));
          await db.batch([metaStatement("strikes", strikes), metaStatement("backoff_until", now() + pause)]);
          throw new Stop("backoff");
        }
        if (error?.status === 404) throw new Missing();
        if (error?.code === "insufficient_scope") {
          if (!lost) await setMeta(db, "grant_lost_at", (lost = now()));
          throw new Stop("no_grant");
        }
        // Three failures in a row: School 21 or 21ID is down, try on a later run.
        if (!optional && ++failures >= 3) throw new Stop("unavailable");
        throw error;
      }
    }
  }

  async function listStudents(): Promise<void> {
    let listing = await getMeta<Listing>(db, "listing");
    if (!listing) {
      const done = await getMeta<number>(db, "listed_at");
      if (done && now() - done < LIST_EVERY) return;
      const all: any[] = (await call("campuses"))?.campuses ?? [];
      const chosen = all
        .map((c) => ({ id: String(c.id), name: city(String(c.shortName)) }))
        .filter((c) => followed.has(c.name.toLowerCase()));
      if (!chosen.length) return;
      listing = { pass: now(), campuses: chosen, index: 0, offset: 0, seen: 0 };
      await setMeta(db, "listing", listing);
    }
    while (listing.index < listing.campuses.length) {
      const campus = listing.campuses[listing.index]!;
      const page = await call("campusStudents", { campusId: campus.id, limit: PAGE, offset: listing.offset });
      const logins: string[] = (page?.participants ?? [])
        .filter((l: unknown) => typeof l === "string" && /^[A-Za-z0-9]{1,32}$/.test(l))
        .map((l: string) => l.toLowerCase());
      const more = (page?.participants?.length ?? 0) === PAGE;
      const seen = listing.seen + logins.length;
      const next: Listing = more
        ? { ...listing, offset: listing.offset + PAGE, seen }
        : { ...listing, index: listing.index + 1, offset: 0, seen: 0, empty: listing.empty || !seen };
      const json = JSON.stringify(logins);
      const statements = [
        {
          sql: "UPDATE students SET campus = ?, pass = ? WHERE login IN (SELECT value FROM json_each(?))",
          params: [campus.name, listing.pass, json],
        },
        {
          sql: `INSERT INTO others (login, pass) SELECT value, ? FROM json_each(?)
                WHERE value NOT IN (SELECT login FROM students)
                ON CONFLICT (login) DO UPDATE SET pass = excluded.pass`,
          params: [listing.pass, json],
        },
        metaStatement("listing", next),
      ];
      // A complete list without a student means they left. An empty list is an upstream fault.
      if (!more && seen > 0) statements.push(...forgetStudents("campus = ? AND pass < ?", [campus.name, listing.pass]));
      await db.batch(statements);
      listing = next;
    }
    await db.batch([
      // Students of a campus that is no longer followed.
      ...forgetStudents("lower(campus) NOT IN (SELECT value FROM json_each(?))", [JSON.stringify([...followed])]),
      ...(listing.empty ? [] : [{ sql: "DELETE FROM others WHERE pass < ?", params: [listing.pass] }]),
      { sql: "DELETE FROM meta WHERE key = 'listing'", params: [] },
      metaStatement("listed_at", now()),
    ]);
  }

  async function graph(): Promise<void> {
    const done = await getMeta<number>(db, "graph_at");
    if (done && now() - done < GRAPH_EVERY) return;
    let projects: { id: number; title: string }[] = [];
    try {
      projects = graphProjects(await call("projects.graph"));
    } catch (error) {
      if (error instanceof Stop) throw error;
    }
    // Projects the graph lacks arrive with the students' own lists.
    await db.batch([
      {
        sql: `INSERT INTO projects (id, title) SELECT value ->> 'id', value ->> 'title' FROM json_each(?) WHERE true
              ON CONFLICT (id) DO NOTHING`,
        params: [JSON.stringify(projects)],
      },
      metaStatement("graph_at", now()),
    ]);
  }

  async function projectDetail(id: number): Promise<void> {
    let detail: any = null;
    try {
      detail = await call("project", { projectId: id }, true);
    } catch (error) {
      if (error instanceof Stop) throw error;
    }
    await db.query(
      `UPDATE projects SET title = COALESCE(?, title), type = COALESCE(?, type), description = COALESCE(?, description),
         xp = COALESCE(?, xp), hours = COALESCE(?, hours), detail_at = ? WHERE id = ?`,
      [text(detail?.title), text(detail?.type), text(detail?.description), int(detail?.xp), int(detail?.durationHours), now(), id],
    );
  }

  /**
   * The five reads of one student. Each commits its data together with the next step number.
   * The profile decides: a login that is not a core student is forgotten except for its name, and
   * for a core student who is not active nothing else is read. Returns whether it is kept.
   */
  async function student(login: string, step: number): Promise<boolean> {
    const save = (assignments: string, values: (string | number | null)[], next: number) => ({
      sql: `UPDATE students SET ${assignments}${assignments && ", "}step = ? WHERE login = ?`,
      params: [...values, next, login],
    });
    if (step <= 0) {
      const p = await call("student", { login });
      const campus = city(String(p?.campus?.shortName ?? ""));
      // A known student keeps the campus of the list; a new one needs it from the profile.
      const [row] = (await db.query("SELECT 1 FROM students WHERE login = ?", [login])).rows;
      if (p?.parallelName !== CORE || (!row && !followed.has(campus.toLowerCase()))) {
        await db.batch([
          {
            sql: `INSERT INTO others (login, check_at, pass) VALUES (?, ?, COALESCE((SELECT pass FROM students WHERE login = ?), 0))
                  ON CONFLICT (login) DO UPDATE SET check_at = excluded.check_at`,
            params: [login, now() + RECHECK_EVERY, login],
          },
          ...forgetStudents("login = ?", [login]),
        ]);
        return false;
      }
      await db.batch([
        { sql: "INSERT OR IGNORE INTO students (login, campus, pass) SELECT login, ?, pass FROM others WHERE login = ?", params: [campus, login] },
        { sql: "DELETE FROM others WHERE login = ?", params: [login] },
        save("wave = ?, status = ?, level = ?, xp = ?", [text(p.className), text(p.status), int(p.level), int(p.expValue)], 1),
      ]);
      if (p.status !== "ACTIVE") {
        // What they were doing is over; what they finished stays.
        await db.query(`DELETE FROM student_projects WHERE login = ? AND status IN (${CURRENT.map(() => "?").join(",")})`, [login, ...CURRENT]);
        await finish(login);
        return true;
      }
    }
    if (step <= 1) {
      const projects: any[] = [];
      for (let offset = 0; ; offset += PAGE) {
        const page: any[] = (await call("studentProjects", { login, limit: PAGE, offset }))?.projects ?? [];
        projects.push(...page);
        if (page.length < PAGE) break;
      }
      const rows = projects
        .filter((p) => Number.isInteger(p?.id) && (STATUSES as readonly string[]).includes(p.status))
        .map((p) => ({
          id: p.id,
          title: text(p.title) ?? String(p.id),
          type: text(p.type),
          status: p.status,
          pct: int(p.finalPercentage),
          at: time(p.completionDateTime),
        }));
      const json = JSON.stringify(rows);
      await db.batch([
        { sql: "DELETE FROM student_projects WHERE login = ?", params: [login] },
        {
          sql: `INSERT OR REPLACE INTO student_projects (login, project_id, status, percentage, completed_at)
                SELECT ?, value ->> 'id', value ->> 'status', value ->> 'pct', value ->> 'at' FROM json_each(?)`,
          params: [login, json],
        },
        {
          sql: `INSERT INTO projects (id, title, type) SELECT value ->> 'id', value ->> 'title', value ->> 'type' FROM json_each(?) WHERE true
                ON CONFLICT (id) DO UPDATE SET title = excluded.title, type = COALESCE(projects.type, excluded.type)`,
          params: [json],
        },
        save("", [], 2),
      ]);
    }
    if (step <= 2) {
      const p = await call("studentPoints", { login });
      await db.batch([
        save("prp = ?, crp = ?, coins = ?", [int(p?.peerReviewPoints), int(p?.codeReviewPoints), int(p?.coins)], 3),
      ]);
    }
    if (step <= 3) {
      const since = now() - XP_WINDOW;
      let total = 0;
      let latest: number | null = null;
      for (let offset = 0; ; offset += PAGE) {
        const answer = await call("studentXpHistory", { login, limit: PAGE, offset });
        const page: any[] = answer?.expHistory ?? [];
        for (const entry of page) {
          const at = time(entry?.accrualDateTime);
          if (at === null) continue;
          latest = Math.max(latest ?? at, at);
          if (at >= since) total += int(entry.expValue) ?? 0;
        }
        if (page.length < PAGE) break;
      }
      await db.batch([save("xp3m = ?, last_xp_at = ?", [total, latest], 4)]);
    }
    const [row] = (await db.query<{ coalition_at: number | null }>("SELECT coalition_at FROM students WHERE login = ?", [login])).rows;
    if (!row?.coalition_at || now() - row.coalition_at >= COALITION_EVERY) {
      let coalition: string | null = null;
      try {
        coalition = text((await call("studentCoalition", { login }, true))?.name);
      } catch (error) {
        // School 21 answers a student without a coalition with an empty body, which the platform
        // reports as a failure. Neither that nor a 404 may hold back the rest of the student.
        if (error instanceof Stop) throw error;
      }
      await db.query("UPDATE students SET coalition = COALESCE(?, coalition), coalition_at = ? WHERE login = ?", [coalition, now(), login]);
    }
    await finish(login);
    return true;
  }

  /** Active students come back within three days (busy ones in 12 hours), others weekly. */
  async function finish(login: string): Promise<void> {
    const recent = now() - 14 * DAY;
    await db.query(
      `UPDATE students SET step = 0, synced_at = ?, next_at = ? + CASE
         WHEN COALESCE(seen_at, 0) >= ? THEN ${ACTIVE_EVERY}
         WHEN status IS NOT 'ACTIVE' THEN ${RARE_EVERY}
         WHEN COALESCE(last_xp_at, 0) >= ?
           OR EXISTS (SELECT 1 FROM student_projects p WHERE p.login = students.login AND p.status IN (${CURRENT.map(() => "?").join(",")}))
         THEN ${ACTIVE_EVERY} ELSE ${IDLE_EVERY} END
       WHERE login = ?`,
      [now(), now(), recent, recent, ...CURRENT, login],
    );
  }

  try {
    // First, and deletes only: this has to work when the database is already full.
    await db.batch([
      // Rows no screen shows: students who left are hidden everywhere, and a project
      // merely assigned to somebody who is not studying now cannot be joined.
      {
        sql: `DELETE FROM student_projects WHERE login IN (SELECT login FROM students WHERE status IN ('EXPELLED', 'BLOCKED'))`,
        params: [],
      },
      {
        sql: `DELETE FROM student_projects WHERE status = 'ASSIGNED' AND login IN (SELECT login FROM students WHERE status IS NOT 'ACTIVE')`,
        params: [],
      },
      { sql: "DELETE FROM marks WHERE expires_at <= ?", params: [now()] },
      { sql: "DELETE FROM alerts_sent WHERE at <= ?", params: [now() - 15 * DAY] },
    ]);
    // Asked on every run, so that a withdrawn grant closes the app within a minute.
    await call("campuses");
    if (lost) {
      await db.query("DELETE FROM meta WHERE key = 'grant_lost_at'");
      lost = null;
    }
    await listStudents();
    await graph();

    // A few details each run fill the catalogue without holding students back.
    const details = await db.query<{ id: number }>(
      "SELECT id FROM projects WHERE detail_at IS NULL OR detail_at < ? ORDER BY detail_at LIMIT 3",
      [now() - DETAIL_EVERY],
    );
    for (const { id } of details.rows) await projectDetail(id);

    for (;;) {
      // Students close to the three-day promise go first, then whoever is due.
      const [known, unknown] = await db.batch([
        {
          sql: `SELECT login, step FROM students WHERE next_at <= ?
                ORDER BY step = 0, COALESCE(synced_at, 0) > ?, next_at, login LIMIT 20`,
          params: [now(), now() - IDLE_EVERY + 12 * HOUR],
        },
        { sql: "SELECT login, 0 AS step FROM others WHERE check_at <= ? ORDER BY check_at, login LIMIT 20", params: [now()] },
      ]);
      // Taken in turns, so that neither refreshes nor unread profiles wait for the other to end.
      const due = Array.from({ length: 20 }, (_, i) => [known!.rows[i], unknown!.rows[i]])
        .flat()
        .filter(Boolean) as { login: string; step: number }[];
      if (!due.length) break;
      for (const { login, step } of due) {
        try {
          if (await student(login, step)) result.students++;
        } catch (error) {
          if (error instanceof Stop || (error as { code?: string }).code === "quota_exceeded") throw error;
          // A 404 may also be a fault on our side. Leavers are removed by the complete campus list.
          const again = now() + (error instanceof Missing ? DAY : HOUR);
          await db.batch([
            { sql: "UPDATE students SET next_at = ? WHERE login = ?", params: [again, login] },
            { sql: "UPDATE others SET check_at = ? WHERE login = ?", params: [again, login] },
          ]);
        }
      }
    }
  } catch (error) {
    if (error instanceof Stop) result.stopped = error.reason;
    else if ((error as { code?: string }).code === "quota_exceeded") {
      // Nothing new is saved until there is room: say that, not that School 21 is down.
      console.error(`quota_exceeded: ${(error as Error).message}`);
      result.stopped = "quota_exceeded";
    }
    else if (typeof (error as { status?: unknown }).status === "number") result.stopped = "unavailable";
    else if (!(error instanceof Missing)) throw error;
  }
  return result;
}
