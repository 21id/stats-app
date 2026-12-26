import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RpcError } from "@21id/app/server";
// The platform's own database process, with its limits and SQL authorizer.
import { AppStore } from "../../serverless/packages/host/src/store.ts";
import { MIGRATIONS, type Db } from "../src/schema.ts";
import type { School } from "../src/sync.ts";

const APP = "00000000-0000-0000-0000-000000000000";

export async function testDb() {
  const dir = mkdtempSync(join(tmpdir(), "stats-"));
  const store = new AppStore(dir);
  const db: Db = {
    query: (sql, params) => store.call(APP, "db.query", { sql, params }) as any,
    batch: async (statements) => ((await store.call(APP, "db.batch", { statements })) as any).results,
    migrate: (migrations) => store.call(APP, "db.migrate", { migrations }) as any,
  };
  await db.migrate(MIGRATIONS);
  return {
    db,
    close() {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export const limited = (retryAfter: number) => new RpcError("school21_limited", "limit", 429, retryAfter);

export interface Upstream {
  logins: string[];
  calls: string[];
  /** Throws for chosen calls. */
  fault?: (method: string, params: any) => void;
}

/** A small synthetic School 21. */
export function upstream(logins: string[]): Upstream & { school: School } {
  const state: Upstream & { school: School } = {
    logins,
    calls: [],
    school: async (method, params: any = {}) => {
      state.calls.push(params.login ? `${method} ${params.login}` : method);
      state.fault?.(method, params);
      if (params.login && !state.logins.includes(params.login)) throw new RpcError("upstream_error", "not found", 404);
      switch (method) {
        case "campuses":
          return { campuses: [{ id: "c1", shortName: "21 Tashkent", fullName: "21 Tashkent" }] };
        case "campusStudents":
          return { participants: state.logins.slice(params.offset, params.offset + params.limit) };
        case "projects.graph":
          return {
            nodes: [{ id: "n1", label: "Basics", items: [
              { id: "i1", code: "C2", handles: ["a", "b"], entityType: "PROJECT", entityId: 1 },
              { id: "i2", code: "CRS", handles: ["a", "b"], entityType: "COURSE", entityId: 9 },
            ] }],
            edges: [{ id: "e1", source: "n1", target: "n1", sourceHandle: "a", targetHandle: "b" }],
          };
        case "project":
          return { projectId: params.projectId, xp: 100, durationHours: 10 };
        case "student":
          return { login: params.login, className: "25_03", parallelName: "Core program", expValue: 900, level: 3, expToNextLevel: 100, campus: { id: "c1", shortName: "21 Tashkent" }, status: "ACTIVE" };
        case "studentProjects":
          return { projects: [
            { id: 1, title: "C2_SimpleBashUtils", type: "GROUP", status: "IN_PROGRESS", finalPercentage: null, completionDateTime: null, teamMembers: null, courseId: null },
            { id: 2, title: "DO1_Linux", type: "INDIVIDUAL", status: "ACCEPTED", finalPercentage: 100, completionDateTime: "2026-11-01T00:00:00Z", teamMembers: null, courseId: null },
          ] };
        case "studentPoints":
          return { peerReviewPoints: 4, codeReviewPoints: 8, coins: 15 };
        case "studentXpHistory":
          return { expHistory: [{ expValue: 100, accrualDateTime: "2026-12-01T00:00:00Z" }, { expValue: 500, accrualDateTime: "2025-01-01T00:00:00Z" }] };
        case "studentCoalition":
          return { coalitionId: 1, name: "Lions", rank: 1 };
      }
    },
  };
  return state;
}

/** A clock that only moves when something sleeps. */
export function clock(start = Date.parse("2026-12-26T00:00:00Z")) {
  const c = {
    at: start,
    now: () => c.at,
    sleep: async (ms: number) => {
      c.at += ms;
    },
  };
  return c;
}
