/** The HTTP API. Everything it touches is passed in, so tests run it without 21ID. */
import type { Session } from "@21id/app/server";
import { seedDemo } from "./demo.ts";
import { alertsEnabled, myMarks, removeMark, sendAlerts, setAlerts, setMark } from "./marks.ts";
import { catalogue, matches, overview, project, stats, students } from "./query.ts";
import { getMeta, MIGRATIONS, VISIBLE, type Db } from "./schema.ts";
import { CONTACTS, decodeFilters, KINDS, type Contact, type Kind } from "./shared.ts";
import { sync, type School } from "./sync.ts";

export interface Deps {
  db: Db;
  kv: {
    get<T>(key: string): Promise<T | null>;
    set(key: string, value: unknown, options?: { ttl?: number }): Promise<void>;
  };
  handleSession(request: Request): Promise<Response | null>;
  session(request: Request): Promise<Session | null>;
  school: School;
  api21(method: "directory.search" | "messages.send", session: Session, params: object): Promise<any>;
  secret(name: string): string | undefined;
  now?: () => number;
}

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const fail = (status: number, code: string) => json({ error: code }, status);
const HOUR = 3_600_000;

export function createApp(deps: Deps) {
  const { db, kv, secret } = deps;
  const now = deps.now ?? Date.now;
  const demo = () => secret("DEMO") === "1";
  const template = (name: Contact | "alert") => secret(`TEMPLATE_${name.toUpperCase()}`);
  let ready: Promise<unknown> | undefined;
  const migrate = () =>
    (ready ??= db.migrate(MIGRATIONS).catch((error) => {
      ready = undefined;
      throw error;
    }));

  /** Template values refuse dots, which look like links to the platform's filter. */
  const values = (title: string) => ({ project: title.replaceAll(".", " ").slice(0, 100) });
  const send = (session: Session, to: string, templateId: string, title: string, key: string = crypto.randomUUID()) =>
    deps.api21("messages.send", session, { template_id: templateId, recipient: to, values: values(title), idempotency_key: key });

  /** Whether the student can be written to through 21ID; the directory is asked once an hour per login. */
  async function reachable(session: Session, login: string): Promise<boolean> {
    if (demo()) return [...login].reduce((sum, c) => sum + c.charCodeAt(0), 0) % 4 > 0;
    const key = `reach:${login}`;
    const cached = await kv.get<boolean>(key);
    if (cached !== null) return cached;
    const found = await deps.api21("directory.search", session, { q: login, limit: 20 });
    const yes = (found?.items ?? []).some((item: any) => String(item?.nickname).toLowerCase() === login);
    await kv.set(key, yes, { ttl: 3600 });
    return yes;
  }

  const titleOf = async (id: number) =>
    (await db.query<{ title: string }>("SELECT title FROM projects WHERE id = ?", [id])).rows[0]?.title;
  const known = async (login: string) =>
    (await db.query(`SELECT 1 FROM students s WHERE s.login = ? AND ${VISIBLE}`, [login])).rows.length > 0;

  async function api(request: Request, me: Session): Promise<Response> {
    const url = new URL(request.url);
    const login = me.user.nickname.toLowerCase();
    const method = request.method;
    const path = url.pathname;
    const body = async () => ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;

    // Without the right to read students, nothing that was read with it is shown.
    if (!demo() && (await getMeta(db, "grant_lost_at"))) return fail(503, "no_access");

    if (method === "GET" && path === "/api/meta") {
      if (demo() && (await getMeta(db, "demo")) === null) await seedDemo(db, login, now());
      // Students who use the app are synced first.
      await db.query(
        `UPDATE students SET seen_at = ?, next_at = CASE WHEN COALESCE(synced_at, 0) < ? THEN 0 ELSE next_at END WHERE login = ?`,
        [now(), now() - 12 * HOUR, login],
      );
      const [data, mine, alerts, self] = await Promise.all([
        overview(db),
        myMarks(db, login, now()),
        alertsEnabled(db, login),
        db.query<{ campus: string; synced_at: number | null }>("SELECT campus, synced_at FROM students WHERE login = ?", [login]),
      ]);
      return json({
        ...data,
        demo: demo(),
        me: { login, campus: self.rows[0]?.campus ?? me.user.campus ?? null, synced: !!self.rows[0]?.synced_at },
        marks: mine,
        alerts,
        contacts: CONTACTS.filter((c) => demo() || template(c)),
        alertsAvailable: demo() || !!template("alert"),
      });
    }
    if (method === "GET" && path === "/api/students") return json(await students(db, decodeFilters(url.searchParams)));
    if (method === "GET" && path === "/api/projects") return json({ projects: await catalogue(db, now(), login) });
    if (method === "GET" && path === "/api/overview") return json(await stats(db, url.searchParams.get("campus")?.slice(0, 64) || null, now()));
    if (method === "GET" && path === "/api/matches") return json(await matches(db, login, now()));

    const one = /^\/api\/projects\/(\d{1,9})$/.exec(path);
    if (method === "GET" && one) {
      const found = await project(db, Number(one[1]), login, now());
      return found ? json(found) : fail(404, "not_found");
    }

    if (path === "/api/marks" && (method === "PUT" || method === "DELETE")) {
      // Only the project and the kind are read: the student is always the signed-in one.
      const input = method === "PUT" ? await body() : Object.fromEntries(url.searchParams);
      const projectId = Number(input.projectId);
      const kind = input.kind as Kind;
      if (!Number.isInteger(projectId) || !KINDS.includes(kind)) return fail(400, "invalid_request");
      if (method === "DELETE") {
        await removeMark(db, login, projectId, kind);
        return json({ ok: true });
      }
      const set = await setMark(db, login, projectId, kind, now());
      if (!set) return fail(403, "not_your_project");
      const alert = template("alert");
      if (alert && !demo()) {
        const title = (await titleOf(projectId))!;
        await sendAlerts(db, login, projectId, kind, now(), (to) => send(me, to, alert, title));
      }
      return json(set);
    }

    if (method === "PUT" && path === "/api/alerts") {
      await setAlerts(db, login, (await body()).enabled === true);
      return json({ ok: true });
    }

    const contact = /^\/api\/contact\/([a-z0-9]{1,32})$/.exec(path);
    if (method === "GET" && contact) {
      if (!(await known(contact[1]!))) return fail(404, "not_found");
      return json({ reachable: await reachable(me, contact[1]!) });
    }
    if (method === "POST" && path === "/api/contact") {
      const input = await body();
      const to = String(input.login ?? "");
      const kind = input.kind as Contact;
      const key = String(input.key ?? "");
      const title = await titleOf(Number(input.projectId));
      if (!CONTACTS.includes(kind) || !title || to === login || !/^[0-9a-f-]{36}$/.test(key) || !(await known(to)))
        return fail(400, "invalid_request");
      if (!(await reachable(me, to))) return fail(409, "no_account");
      if (demo()) return json({ sent: true });
      const templateId = template(kind);
      if (!templateId) return fail(503, "not_configured");
      await send(me, to, templateId, title, key);
      return json({ sent: true });
    }
    return fail(404, "not_found");
  }

  return async function fetch(request: Request): Promise<Response> {
    const signIn = await deps.handleSession(request);
    if (signIn) return signIn;

    const { pathname } = new URL(request.url);
    if (pathname === "/api/sync") {
      // Set by the platform on scheduled calls; it strips this header from visitors' requests.
      if (request.method !== "POST" || !request.headers.has("x-21id-schedule")) return fail(404, "not_found");
      await migrate();
      if (demo()) return json({ skipped: "demo" });
      const campuses = (secret("CAMPUSES") || "Tashkent,Samarkand").split(",").map((c) => c.trim()).filter(Boolean);
      const result = await sync({ db, school: deps.school, campuses, now });
      console.log(`sync: ${JSON.stringify(result)}`);
      return json(result);
    }

    try {
      const me = await deps.session(request);
      if (!me) return fail(401, "sign_in");
      await migrate();
      return await api(request, me);
    } catch (error: any) {
      // Refusals of the platform (consent, limits) reach the page as codes it can explain.
      if (typeof error?.status === "number" && typeof error.code === "string")
        return fail(error.status >= 400 && error.status < 500 ? error.status : 502, error.code);
      throw error;
    }
  };
}
