/** Synthetic students for local viewing. No real data: names are made of syllables. */
import { metaStatement, type Db } from "./schema.ts";
import { MARK_DAYS, MARK_STATUSES, KINDS, type Status } from "./shared.ts";

const DAY = 86_400_000;
const PROJECTS = [
  "C2 SimpleBashUtils", "C3 s21_string", "C4 s21_math", "C5 s21_decimal", "C6 s21_matrix", "C7 SmartCalc v1",
  "C8 3DViewer v1", "CPP1 s21_matrix+", "CPP2 s21_containers", "CPP3 SmartCalc v2", "DO1 Linux", "DO2 LinuxNetwork",
  "DO5 SimpleDocker", "SQL1 Bootcamp", "A1 Maze", "A2 SimpleNavigator", "SP1 Test", "JAVA Retail Analytics",
];
const COALITIONS = ["Lions", "Falcons", "Wolves", "Dolphins"];
const WAVES = ["24_03_TAS", "24_10_TAS", "25_03_TAS", "25_03_SKD"];
const POOLS = ["Core program", "Survival camp"];
const SYLLABLES = ["al", "be", "da", "el", "fa", "gu", "ka", "li", "mo", "na", "ro", "sa", "ti", "ur", "vo", "za"];

export async function seedDemo(db: Db, viewer: string, now: number, size = 600): Promise<void> {
  // Fixed generator: the same demo on every run.
  let seed = 21;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const pick = <T>(list: readonly T[]) => list[random(list.length)]!;

  const students: object[] = [];
  const rows: object[] = [];
  const marks: object[] = [];
  const logins = new Set<string>([viewer]);
  while (logins.size < size) logins.add(pick(SYLLABLES) + pick(SYLLABLES) + pick(SYLLABLES) + (random(3) ? pick(SYLLABLES) : ""));

  for (const login of logins) {
    const level = 1 + random(14);
    const wave = pick(WAVES);
    students.push({
      login,
      campus: wave.endsWith("SKD") ? "Samarkand" : "Tashkent",
      coalition: pick(COALITIONS),
      wave,
      pool: pick(POOLS),
      level,
      xp: level * 900 + random(900),
      prp: random(30),
      crp: random(60),
      coins: random(500),
      xp3m: random(2500),
      synced: now - random(48) * 3_600_000,
    });
    const taken = new Set<number>();
    const count = login === viewer ? PROJECTS.length : 3 + random(6);
    while (taken.size < count) taken.add(1 + random(PROJECTS.length));
    for (const id of taken) {
      const status: Status =
        login === viewer && id <= 4
          ? (["ACCEPTED", "IN_PROGRESS", "REGISTERED", "IN_REVIEWS"] as const)[id - 1]!
          : pick(["ACCEPTED", "ACCEPTED", "ACCEPTED", "IN_PROGRESS", "IN_REVIEWS", "REGISTERED", "FAILED"] as const);
      rows.push({ login, id, status, pct: status === "ACCEPTED" ? 80 + random(46) : null, at: status === "ACCEPTED" ? now - random(400) * DAY : null });
      if (login !== viewer && !random(6))
        for (const kind of KINDS)
          if (MARK_STATUSES[kind].includes(status)) {
            const created = now - random(MARK_DAYS) * DAY;
            marks.push({ login, id, kind, created, expires: created + MARK_DAYS * DAY });
            break;
          }
    }
  }

  const from = (rows: object[], fields: string) => ({
    sql: `SELECT ${fields.split(" ").map((f) => `value ->> '${f}'`).join(", ")} FROM json_each(?)`,
    params: [JSON.stringify(rows)],
  });
  const insert = (into: string, fields: string, data: object[]) => {
    const { sql, params } = from(data, fields);
    return { sql: `INSERT OR IGNORE INTO ${into} ${sql}`, params };
  };
  await db.batch([
    insert(
      "projects (id, title, type, description, xp, hours, detail_at)",
      "id title type description xp hours at",
      PROJECTS.map((title, i) => ({ id: i + 1, title, type: i % 4 ? "INDIVIDUAL" : "GROUP", description: "Demo project.", xp: 200 + 50 * i, hours: 20 + 5 * i, at: now })),
    ),
    insert(
      "students (login, campus, coalition, wave, pool, level, xp, prp, crp, coins, xp3m, synced_at)",
      "login campus coalition wave pool level xp prp crp coins xp3m synced",
      students,
    ),
    insert("student_projects (login, project_id, status, percentage, completed_at)", "login id status pct at", rows),
    insert("marks (login, project_id, kind, created_at, expires_at)", "login id kind created expires", marks),
    metaStatement("demo", viewer),
  ]);
}
