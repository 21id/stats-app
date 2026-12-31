import { afterEach, beforeEach, expect, test } from "bun:test";
import { createApp, type Deps } from "../src/app.ts";
import { sendAlerts, setAlerts, setMark } from "../src/marks.ts";
import { students } from "../src/query.ts";
import { search } from "../src/search.ts";
import { decodeFilters, encodeFilters, noFilters } from "../src/shared.ts";
import { testDb } from "./helpers.ts";

let t: Awaited<ReturnType<typeof testDb>>;
beforeEach(async () => (t = await testDb()));
afterEach(() => t.close());

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-26T00:00:00Z");

async function seed() {
  const add = async (login: string, coalition: string, level: number, projects: [number, string][]) => {
    await t.db.query("INSERT INTO students (login, campus, coalition, level, xp, synced_at) VALUES (?, 'Tashkent', ?, ?, ?, ?)", [login, coalition, level, level * 100, NOW]);
    for (const [id, status] of projects) await t.db.query("INSERT INTO student_projects (login, project_id, status) VALUES (?, ?, ?)", [login, id, status]);
  };
  await t.db.query("INSERT INTO projects (id, title) VALUES (1, 'Bash'), (2, 'Linux')");
  await add("marina", "Lions", 5, [[1, "IN_PROGRESS"], [2, "ACCEPTED"]]);
  await add("maksim", "Lions", 3, [[1, "IN_PROGRESS"], [2, "IN_PROGRESS"]]);
  await add("boris", "Wolves", 7, [[1, "ACCEPTED"]]);
}
const find = async (query: string) => (await students(t.db, decodeFilters(new URLSearchParams(query)))).rows.map((r) => r.login);

test("search forgives typos and puts the best match first", () => {
  const logins = ["marina", "maksim", "boris", "marinaed"];
  expect(search("marina", logins)).toEqual(["marina", "marinaed"]);
  expect(search("mraina", logins)).toContain("marina");
  expect(search("borsi", logins)).toEqual(["boris"]);
  expect(search("maks", logins)[0]).toBe("maksim");
  expect(search("zzzz", logins)).toEqual([]);
});

test("search and column, project and status filters combine", async () => {
  await seed();
  expect(await find("")).toEqual(["boris", "marina", "maksim"]);
  expect(await find("q=marnia&coalition=Lions")).toEqual(["marina"]);
  expect(await find("coalition=Lions&level_max=4")).toEqual(["maksim"]);
  expect(await find("project=1&status=IN_PROGRESS&sort=login")).toEqual(["maksim", "marina"]);
  expect(await find("project=1&project=2&match=all&status=IN_PROGRESS")).toEqual(["maksim"]);
  expect(await find("project=2&status=ACCEPTED")).toEqual(["marina"]);
  expect(await find("status=ACCEPTED&sort=-level")).toEqual(["boris", "marina"]);
  expect(await find("q=boris&coalition=Lions")).toEqual([]);
  expect((await students(t.db, decodeFilters(new URLSearchParams("q=maksim")))).rows[0]!.current.map((p) => p.title).sort()).toEqual(["Bash", "Linux"]);
});

test("filters survive a round trip through the URL", () => {
  const f = { ...noFilters(), q: "ma", text: { wave: ["25_03", "a,b"] }, range: { xp: [10, null] as [number, null] }, projects: [1, 2], status: ["ACCEPTED" as const], match: "all" as const, sort: "coins" as const, desc: false, page: 3 };
  expect(decodeFilters(encodeFilters(f))).toEqual(f);
  expect(String(encodeFilters(noFilters()))).toBe("");
});

function app(user: string | null, over: Partial<Deps> = {}) {
  const sent: any[] = [];
  const fetch = createApp({
    db: t.db,
    kv: { get: async () => null, set: async () => {} },
    handleSession: async () => null,
    session: async () => (user ? { token: "21mini_x", user: { sub: "s", nickname: user } } : null),
    school: async () => ({}),
    api21: async (method, _me, params: any) => {
      if (method === "directory.search") return { items: params.q === "boris" ? [{ nickname: "boris" }] : [] };
      sent.push(params);
      return { status: "accepted" };
    },
    secret: (name) => (name.startsWith("TEMPLATE_") ? `id-${name}` : undefined),
    now: () => NOW,
    ...over,
  });
  const call = async (path: string, method = "GET", body?: unknown) => {
    const response = await fetch(new Request(`http://app/api${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) }));
    return { status: response.status, body: (await response.json()) as any };
  };
  return { call, sent };
}

test("nothing is returned without sign-in", async () => {
  await seed();
  const { call } = app(null);
  for (const [path, method] of [["/overview", "GET"], ["/matches", "GET"], ["/meta", "GET"], ["/students", "GET"], ["/projects", "GET"], ["/projects/1", "GET"], ["/contact/boris", "GET"], ["/marks", "PUT"], ["/alerts", "PUT"], ["/contact", "POST"]])
    expect(await call(path!, method)).toEqual({ status: 401, body: { error: "sign_in" } });
});

test("nothing is served once the grant is lost", async () => {
  await seed();
  await t.db.query("INSERT INTO meta (key, value) VALUES ('grant_lost_at', '1')");
  const { call } = app("marina");
  for (const path of ["/meta", "/overview", "/matches", "/students", "/projects", "/projects/1", "/contact/boris"])
    expect(await call(path)).toEqual({ status: 503, body: { error: "no_access" } });
});

test("expelled students are hidden from the table, marks, counts and contact", async () => {
  await seed();
  await setMark(t.db, "boris", 1, "can_review", NOW);
  await t.db.query("UPDATE students SET status = 'EXPELLED' WHERE login = 'boris'");
  const { call } = app("marina");
  expect(await find("q=boris")).toEqual([]);
  expect((await call("/projects/1")).body).toMatchObject({ marks: [], finished: { total: 0 } });
  expect((await call("/projects")).body.projects.find((p: any) => p.id === 1)).toMatchObject({ finished: 0, can_review: 0 });
  expect((await call("/contact/boris")).status).toBe(404);
  expect((await call("/overview")).body).toMatchObject({ students: 2, teammates: 0, campuses: [{ name: "Tashkent", students: 2 }] });
  expect((await call("/matches")).body.projects[0].people.map((p: any) => p.login)).toEqual(["maksim"]);
});

test("matching lists others on my current projects, teammate seekers first", async () => {
  await seed();
  await setMark(t.db, "maksim", 1, "teammate", NOW);
  const { projects } = (await app("marina").call("/matches")).body;
  expect(projects.map((p: any) => p.title)).toEqual(["Bash"]);
  expect(projects[0].people).toEqual([{ login: "maksim", level: 3, coalition: "Lions", campus: "Tashkent", status: "IN_PROGRESS", marks: ["teammate"] }]);
  expect((await app("marina").call("/overview?campus=Samarkand")).body).toMatchObject({ students: 0, inProgress: 0, teammates: 0 });
});

test("sync runs only on the platform's schedule", async () => {
  let asked = 0;
  const { call } = app("marina", { school: async () => (asked++, {}) });
  expect((await call("/sync", "POST")).status).toBe(404);
  expect(asked).toBe(0);
});

test("marks are set for the signed-in student and only on their own projects", async () => {
  await seed();
  const marina = app("Marina");
  // A login in the body changes nothing.
  expect((await marina.call("/marks", "PUT", { projectId: 1, kind: "teammate", login: "maksim" })).status).toBe(200);
  expect((await t.db.query("SELECT login, expires_at FROM marks")).rows).toEqual([{ login: "marina", expires_at: NOW + 14 * DAY }]);
  expect((await app("boris").call("/marks", "PUT", { projectId: 2, kind: "teammate" })).status).toBe(403);
  expect((await app("boris").call("/marks", "PUT", { projectId: 1, kind: "teammate" })).status).toBe(403);
  await app("boris").call("/marks?projectId=1&kind=teammate", "DELETE");
  expect((await t.db.query("SELECT COUNT(*) AS n FROM marks")).rows).toEqual([{ n: 1 }]);
});

test("expired marks are hidden and can be renewed", async () => {
  await seed();
  await setMark(t.db, "marina", 1, "teammate", NOW - 15 * DAY);
  const { call } = app("maksim");
  expect((await call("/projects/1")).body.marks).toEqual([]);
  await setMark(t.db, "marina", 1, "teammate", NOW);
  expect((await call("/projects/1")).body.marks).toEqual([{ login: "marina", kind: "teammate", expiresAt: NOW + 14 * DAY }]);
});

test("contact goes through 21ID only to students with an account", async () => {
  await seed();
  const { call, sent } = app("marina");
  const key = crypto.randomUUID();
  expect((await call("/contact/boris")).body).toEqual({ reachable: true });
  expect(await call("/contact", "POST", { login: "maksim", kind: "teammate", projectId: 1, key })).toEqual({ status: 409, body: { error: "no_account" } });
  expect((await call("/contact", "POST", { login: "boris", kind: "review", projectId: 1, key })).status).toBe(200);
  expect(sent).toEqual([{ template_id: "id-TEMPLATE_REVIEW", recipient: "boris", values: { project: "Bash" }, idempotency_key: key }]);
});

test("alerts are off by default, match the other side and stop at three a day", async () => {
  await seed();
  await setMark(t.db, "marina", 2, "can_review", NOW);
  await setMark(t.db, "maksim", 2, "reviewer", NOW);
  const to: string[] = [];
  const alert = (from: string, at = NOW) => sendAlerts(t.db, from, 2, "reviewer", at, async (login) => void to.push(login));
  await alert("maksim");
  expect(to).toEqual([]);
  await setAlerts(t.db, "marina", true);
  for (const from of ["a", "a", "b", "c", "d"]) await alert(from);
  expect(to).toEqual(["marina", "marina", "marina"]);
  await alert("e", NOW + DAY + 1);
  expect(to.length).toBe(4);
});
