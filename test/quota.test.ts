import { expect, test } from "bun:test";
import { RpcError } from "@21id/app/server";
import { sync } from "../src/sync.ts";
import { testDb, upstream } from "./helpers.ts";

test("a failed write is reported as a full database, not as School 21 being away", async () => {
  const { db, close } = await testDb();
  const full = { ...db, batch: async (statements: Parameters<typeof db.batch>[0]) => {
    if (statements.some((s) => s.sql.startsWith("INSERT"))) throw new RpcError("quota_exceeded", "Database is full (50 MB)", 413);
    return db.batch(statements);
  } } as typeof db;
  const result = await sync({ db: full, school: upstream(["anna"]).school, campuses: ["Tashkent"], sleep: async () => {} });
  expect(result.stopped).toBe("quota_exceeded");
  close();
});

test("rows no screen shows are removed, what was finished stays", async () => {
  const { db, close } = await testDb();
  await db.batch([
    { sql: "INSERT INTO students (login, campus, status, next_at) VALUES ('gone','Tashkent','EXPELLED',9e15), ('away','Tashkent','FROZEN',9e15), ('here','Tashkent','ACTIVE',9e15)", params: [] },
    { sql: "INSERT INTO student_projects (login, project_id, status) VALUES ('gone',1,'ACCEPTED'), ('away',1,'ACCEPTED'), ('away',2,'ASSIGNED'), ('here',2,'ASSIGNED')", params: [] },
  ]);
  await sync({ db, school: async () => { throw new RpcError("upstream_error", "down", 502); }, campuses: [], sleep: async () => {} });
  const { rows } = await db.query("SELECT login, project_id FROM student_projects ORDER BY login");
  expect(rows).toEqual([{ login: "away", project_id: 1 }, { login: "here", project_id: 2 }]);
  close();
});
