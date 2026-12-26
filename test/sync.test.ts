import { afterEach, beforeEach, expect, test } from "bun:test";
import { graphProjects, sync, ACTIVE_EVERY, GRANT_GRACE, RARE_EVERY, RECHECK_EVERY } from "../src/sync.ts";
import { MIGRATIONS } from "../src/schema.ts";
import { RpcError } from "@21id/app/server";
import { setMark } from "../src/marks.ts";
import { clock, limited, testDb, upstream } from "./helpers.ts";

let t: Awaited<ReturnType<typeof testDb>>;
beforeEach(async () => (t = await testDb()));
afterEach(() => t.close());

const run = (u: ReturnType<typeof upstream>, c: ReturnType<typeof clock>, budgetMs = 45_000) =>
  sync({ db: t.db, school: u.school, campuses: ["Tashkent"], now: c.now, sleep: c.sleep, budgetMs });
const rows = async (sql: string) => (await t.db.query(sql)).rows;

test("a sync stores students, projects and three months of XP", async () => {
  const u = upstream(["alice", "bob"]);
  const c = clock();
  expect(await run(u, c)).toMatchObject({ students: 2 });
  expect(await rows("SELECT login, campus, coalition, wave, level, xp, prp, crp, coins, xp3m, step, next_at - synced_at AS wait FROM students ORDER BY login")).toEqual(
    ["alice", "bob"].map((login) => ({ login, campus: "Tashkent", coalition: "Lions", wave: "25_03", level: 3, xp: 900, prp: 4, crp: 8, coins: 15, xp3m: 100, step: 0, wait: ACTIVE_EVERY })),
  );
  expect(await rows("SELECT id, title FROM projects ORDER BY id")).toEqual([
    { id: 1, title: "C2_SimpleBashUtils" },
    { id: 2, title: "DO1_Linux" },
  ]);
});

test("an interrupted sync continues with the request it did not make", async () => {
  const u = upstream(["alice", "bob", "carol"]);
  const c = clock();
  const first = await run(u, c, 12_000);
  expect(first.stopped).toBe("budget");
  const [partial] = await rows("SELECT login, step FROM students WHERE step > 0");
  expect(partial).toBeDefined();
  for (let i = 0; i < 10; i++) await run(u, c, 12_000);
  expect(await rows("SELECT COUNT(*) AS n FROM students WHERE synced_at IS NOT NULL AND step = 0")).toEqual([{ n: 3 }]);
  // No read of a student happened twice, and the list was read once.
  const reads = u.calls.filter((call) => call.startsWith("student"));
  expect(reads.length).toBe(new Set(reads).size);
  expect(reads.length).toBe(15);
  expect(u.calls.filter((call) => call === "campusStudents").length).toBe(1);
});

test("requests are at most one a second", async () => {
  const c = clock();
  const u = upstream(["alice", "bob"]);
  const times: number[] = [];
  u.fault = () => void times.push(c.now());
  await run(u, c);
  expect(times.length).toBeGreaterThan(5);
  expect(times.slice(1).every((at, i) => at - times[i]! >= 1000)).toBe(true);
});

test("429 makes the sync back off, then continue where it was", async () => {
  const u = upstream(["alice"]);
  const c = clock();
  u.fault = (method) => {
    if (method === "studentPoints") throw limited(600);
  };
  expect((await run(u, c)).stopped).toBe("backoff");
  expect(await rows("SELECT step FROM students")).toEqual([{ step: 2 }]);

  const before = u.calls.length;
  c.at += 500_000;
  expect((await run(u, c)).stopped).toBe("backoff");
  expect(u.calls.length).toBe(before);

  u.fault = undefined;
  c.at += 101_000;
  await run(u, c);
  expect(await rows("SELECT step, prp, xp3m FROM students")).toEqual([{ step: 0, prp: 4, xp3m: 100 }]);
  expect(u.calls.filter((call) => call === "studentProjects alice").length).toBe(1);
});

test("the one-second limit shared with other apps is waited out", async () => {
  const u = upstream(["alice"]);
  let refused = false;
  u.fault = () => {
    if (!refused) {
      refused = true;
      throw limited(1);
    }
  };
  expect(await run(u, clock())).toMatchObject({ students: 1 });
});

test("a student removed upstream disappears with their projects and marks", async () => {
  const u = upstream(["alice", "bob"]);
  const c = clock();
  await run(u, c);
  await setMark(t.db, "bob", 1, "teammate", c.now());
  u.logins = ["alice"];
  c.at += 13 * 3_600_000;
  await run(u, c);
  expect(await rows("SELECT login FROM students")).toEqual([{ login: "alice" }]);
  expect(await rows("SELECT DISTINCT login FROM student_projects")).toEqual([{ login: "alice" }]);
  expect(await rows("SELECT * FROM marks")).toEqual([]);
});

test("an empty list or an outage removes nobody", async () => {
  const u = upstream(["alice"]);
  const c = clock();
  await run(u, c);
  u.logins = [];
  u.fault = (method) => {
    if (method !== "campuses" && method !== "campusStudents") throw new Error("down");
  };
  c.at += 13 * 3_600_000;
  await run(u, c);
  expect(await rows("SELECT login FROM students")).toEqual([{ login: "alice" }]);
});

test("a 404 for one student deletes nothing", async () => {
  const u = upstream(["alice"]);
  const c = clock();
  await run(u, c);
  await setMark(t.db, "alice", 1, "teammate", c.now());
  u.fault = (method) => {
    if (method === "student") throw new RpcError("upstream_error", "app_not_found", 404);
  };
  c.at += 13 * 3_600_000;
  await run(u, c);
  expect(await rows("SELECT login FROM marks")).toEqual([{ login: "alice" }]);
});

test("students of a campus no longer followed are deleted", async () => {
  const u = upstream(["alice"]);
  const c = clock();
  await run(u, c);
  await t.db.query("INSERT INTO students (login, campus) VALUES ('gone', 'Samarkand')");
  c.at += 13 * 3_600_000;
  await run(u, c);
  expect(await rows("SELECT login FROM students")).toEqual([{ login: "alice" }]);
});

test("a lost grant keeps data for seven days, then deletes it; a returned one is noticed", async () => {
  const u = upstream(["alice"]);
  const c = clock();
  await run(u, c);
  const refuse = () => {
    throw new RpcError("insufficient_scope", "no grant", 403);
  };
  u.fault = refuse;
  c.at += 60_000;
  expect((await run(u, c)).stopped).toBe("no_grant");
  expect(await rows("SELECT COUNT(*) AS n FROM meta WHERE key = 'grant_lost_at'")).toEqual([{ n: 1 }]);
  expect(await rows("SELECT login FROM students")).toEqual([{ login: "alice" }]);
  c.at += GRANT_GRACE;
  await run(u, c);
  expect(await rows("SELECT login FROM students UNION ALL SELECT login FROM student_projects")).toEqual([]);
  u.fault = undefined;
  c.at += 60_000;
  await run(u, c);
  expect(await rows("SELECT COUNT(*) AS n FROM meta WHERE key = 'grant_lost_at'")).toEqual([{ n: 0 }]);
  expect(await rows("SELECT login FROM students")).toEqual([{ login: "alice" }]);
});

test("projects come from the graph's items; courses do not", async () => {
  expect(graphProjects(await upstream([]).school("projects.graph"))).toEqual([{ id: 1, title: "C2" }]);
});

test("only the profile of a student who is not active is read, and only weekly", async () => {
  const u = upstream(["alice"]);
  const school = u.school;
  u.school = async (method, params) => {
    const answer = await school(method, params);
    return method === "student" ? { ...answer, status: "EXPELLED" } : answer;
  };
  await run(u, clock());
  expect(u.calls.filter((call) => call.startsWith("student"))).toEqual(["student alice"]);
  expect(await rows("SELECT next_at - synced_at AS wait, step FROM students")).toEqual([{ wait: RARE_EVERY, step: 0 }]);
});

test("a missing coalition, which arrives as a failure, does not hold a student back", async () => {
  const u = upstream(["alice"]);
  u.fault = (method) => {
    if (method === "studentCoalition") throw new RpcError("upstream_error", "School 21 API unavailable", 502);
  };
  expect(await run(u, clock())).toMatchObject({ students: 1 });
  expect(await rows("SELECT coalition, step, synced_at IS NOT NULL AS done FROM students")).toEqual([{ coalition: null, step: 0, done: 1 }]);
});

/** The same School 21, with some profiles changed. */
function profiles(logins: string[], change: (login: string) => object) {
  const u = upstream(logins);
  const school = u.school;
  u.school = async (method, params: any) => {
    const answer = await school(method, params);
    return method === "student" ? { ...answer, ...change(params.login) } : answer;
  };
  return u;
}
const kept = () => rows("SELECT login FROM students ORDER BY login");

test("only core students are kept; others are a bare login, rechecked monthly", async () => {
  const pools: Record<string, string | null> = { core: "Core program", camp: "Survival camp", intensive: "Intensive Parallel 1", none: null };
  const u = profiles(Object.keys(pools), (login) => ({ parallelName: pools[login] }));
  const c = clock();
  expect(await run(u, c)).toMatchObject({ students: 1 });
  expect(await kept()).toEqual([{ login: "core" }]);
  expect(await rows("SELECT DISTINCT login FROM student_projects")).toEqual([{ login: "core" }]);
  expect(await rows("SELECT * FROM others WHERE login = 'camp'")).toEqual([{ login: "camp", check_at: expect.any(Number), pass: expect.any(Number) }]);
  // For the others nothing but the profile is read.
  expect(u.calls.filter((call) => / (camp|intensive|none)$/.test(call))).toEqual(["student camp", "student intensive", "student none"]);

  pools.camp = "Core program";
  const before = u.calls.length;
  c.at += RECHECK_EVERY - 3_600_000;
  await run(u, c);
  expect(u.calls.slice(before)).not.toContain("student camp");
  c.at += 2 * 3_600_000;
  await run(u, c);
  expect(await kept()).toEqual([{ login: "camp" }, { login: "core" }]);
  expect(await rows("SELECT login FROM others ORDER BY login")).toEqual([{ login: "intensive" }, { login: "none" }]);
});

test("a student who is no longer core is deleted with their projects and marks", async () => {
  let pool = "Core program";
  const u = profiles(["alice"], () => ({ parallelName: pool }));
  const c = clock();
  await run(u, c);
  await setMark(t.db, "alice", 1, "teammate", c.now());
  pool = "Intensive Python";
  c.at += 13 * 3_600_000;
  await run(u, c);
  expect(await rows("SELECT login FROM students UNION ALL SELECT login FROM student_projects UNION ALL SELECT login FROM marks")).toEqual([]);
  expect(await rows("SELECT login FROM others")).toEqual([{ login: "alice" }]);
});

test("the migration deletes non-core rows stored before", async () => {
  await t.db.query("DROP TABLE others");
  await t.db.query("ALTER TABLE students ADD COLUMN pool TEXT");
  await t.db.query("INSERT INTO students (login, pool) VALUES ('core', 'Core program'), ('camp', 'Survival camp'), ('unread', NULL)");
  await t.db.query("INSERT INTO student_projects (login, project_id, status) VALUES ('core', 1, 'ACCEPTED'), ('camp', 1, 'ACCEPTED')");
  for (const sql of MIGRATIONS[1]!.sql) await t.db.query(sql);
  expect(await rows("SELECT login FROM students UNION ALL SELECT login FROM student_projects")).toEqual([{ login: "core" }, { login: "core" }]);
  expect(await rows("SELECT login FROM others ORDER BY login")).toEqual([{ login: "camp" }, { login: "unread" }]);
});
