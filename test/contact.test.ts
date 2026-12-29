// Writing to other students with the real platform calls (no demo): who may be written to, and how often.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { RpcError } from "@21id/app/server";
import { createApp, type Deps } from "../src/app.ts";
import { testDb, upstream } from "./helpers.ts";

let t: Awaited<ReturnType<typeof testDb>>;
let sent: any[];
let searches: number;
let refuse: RpcError | Error | undefined;
let secrets: Record<string, string>;
let me: string | null;
beforeEach(async () => {
  t = await testDb();
  sent = [];
  searches = 0;
  refuse = undefined;
  me = "Viewer";
  secrets = { TEMPLATE_TEAMMATE: "tpl-team", TEMPLATE_ALERT: "tpl-alert" };
  await t.db.query("INSERT INTO projects (id, title) VALUES (1, 'C2 s21.math')");
  for (const login of ["viewer", "peer", "ghost"]) {
    await t.db.query("INSERT INTO students (login, campus, synced_at) VALUES (?, 'Tashkent', 1)", [login]);
    await t.db.query("INSERT INTO student_projects (login, project_id, status) VALUES (?, 1, 'IN_PROGRESS')", [login]);
  }
});
afterEach(() => t.close());

function app(extra: Partial<Deps> = {}) {
  const kv = new Map<string, unknown>();
  const handle = createApp({
    db: t.db,
    kv: { get: async <V>(key: string) => (kv.has(key) ? (kv.get(key) as V) : null), set: async (key, value) => void kv.set(key, value) },
    handleSession: async (request) => (request.url.endsWith("/api/21id/session") ? new Response("session") : null),
    session: async () => (me ? { token: "t", user: { sub: "1", nickname: me } } : null),
    school: upstream([]).school,
    api21: async (method, _, params: any) => {
      if (refuse) throw refuse;
      if (method === "directory.search") return (searches++, { items: params.q === "peer" ? [{ nickname: "Peer" }] : [] });
      sent.push(params);
      return {};
    },
    secret: (name) => secrets[name],
    ...extra,
  });
  return async (method: string, path: string, body?: unknown) => {
    const response = await handle(new Request(`https://s.example${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) }));
    return { status: response.status, body: (response.headers.get("content-type")?.includes("json") ? await response.json() : await response.text()) as any };
  };
}
const key = "00000000-0000-4000-8000-000000000001";
const message = { login: "peer", projectId: 1, kind: "teammate", key };

test("sign-in is handled first, and nothing else is answered without a session", async () => {
  const call = app();
  expect((await call("GET", "/api/21id/session")).body).toBe("session");
  me = null;
  expect(await call("GET", "/api/meta")).toMatchObject({ status: 401, body: { error: "sign_in" } });
  expect((await call("GET", "/api/sync")).status).toBe(404);
});

test("a message goes only to a listed student with an account, from the signed-in one", async () => {
  const call = app();
  expect((await call("GET", "/api/contact/nobody")).status).toBe(404);
  expect((await call("GET", "/api/contact/peer")).body).toEqual({ reachable: true });
  expect((await call("GET", "/api/contact/peer")).body).toEqual({ reachable: true });
  expect(searches).toBe(1);
  expect((await call("GET", "/api/contact/ghost")).body).toEqual({ reachable: false });
  for (const bad of [{ login: "viewer" }, { kind: "spam" }, { projectId: 99 }, { key: "x" }, { login: "nobody" }])
    expect((await call("POST", "/api/contact", { ...message, ...bad })).status).toBe(400);
  expect((await call("POST", "/api/contact")).status).toBe(400);
  expect((await call("POST", "/api/contact", { ...message, login: "ghost" })).body).toEqual({ error: "no_account" });
  expect((await call("POST", "/api/contact", { ...message, kind: "review" })).body).toEqual({ error: "not_configured" });
  expect((await call("POST", "/api/contact", message)).body).toEqual({ sent: true });
  // Dots would look like a link to the platform's filter.
  expect(sent).toEqual([{ template_id: "tpl-team", recipient: "peer", values: { project: "C2 s21 math" }, idempotency_key: key }]);
});

test("a platform refusal keeps its code, a platform failure is a 502 and a bug is not hidden", async () => {
  const call = app();
  refuse = new RpcError("limit_daily", "limit", 429);
  expect(await call("POST", "/api/contact", message)).toMatchObject({ status: 429, body: { error: "limit_daily" } });
  refuse = new RpcError("upstream_error", "down", 500);
  expect((await call("POST", "/api/contact", message)).status).toBe(502);
  refuse = new Error("bug");
  await expect(call("POST", "/api/contact", message)).rejects.toThrow("bug");
});

test("a new mark alerts subscribers once, with the server's template", async () => {
  const call = app();
  me = "peer";
  await call("PUT", "/api/alerts", { enabled: true });
  await call("PUT", "/api/marks", { projectId: 1, kind: "teammate" });
  me = "viewer";
  expect((await call("PUT", "/api/marks", { projectId: 1, kind: "teammate", login: "peer" })).status).toBe(200);
  expect((await call("PUT", "/api/marks", { projectId: 1, kind: "teammate" })).status).toBe(200);
  expect(sent.map((each) => [each.recipient, each.template_id])).toEqual([["peer", "tpl-alert"]]);
  expect((await call("PUT", "/api/marks", { projectId: 1, kind: "can_review" })).status).toBe(403);
  for (const bad of [undefined, { projectId: "x", kind: "teammate" }, { projectId: 1, kind: "boss" }])
    expect((await call("PUT", "/api/marks", bad)).status).toBe(400);
  expect((await call("DELETE", "/api/marks?projectId=1&kind=teammate")).body).toEqual({ ok: true });
  await call("PUT", "/api/alerts", {});
  expect((await call("GET", "/api/meta")).body.alerts).toBe(false);
});

test("an alert the platform refuses does not fail the mark", async () => {
  const call = app();
  me = "peer";
  await call("PUT", "/api/alerts", { enabled: true });
  await call("PUT", "/api/marks", { projectId: 1, kind: "teammate" });
  me = "viewer";
  refuse = new RpcError("limit_daily", "limit", 429);
  expect((await call("PUT", "/api/marks", { projectId: 1, kind: "teammate" })).status).toBe(200);
});

test("unknown pages and projects are not found, and the scheduled sync runs only for the platform", async () => {
  const call = app();
  expect((await call("GET", "/api/projects/999")).status).toBe(404);
  expect((await call("GET", "/api/nothing")).status).toBe(404);
  expect((await call("POST", "/api/sync")).status).toBe(404);
});

test("a failed migration is tried again on the next request", async () => {
  let attempts = 0;
  const db = { ...t.db, migrate: async (m: any) => (attempts++ ? t.db.migrate(m) : Promise.reject(new Error("locked"))) };
  const call = app({ db });
  await expect(call("GET", "/api/projects")).rejects.toThrow("locked");
  expect((await call("GET", "/api/projects")).status).toBe(200);
});
