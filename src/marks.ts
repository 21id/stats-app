/** "Need a teammate", "need a reviewer", "can review": set by a student for their own projects only. */
import { VISIBLE, type Db } from "./schema.ts";
import { MARK_DAYS, MARK_STATUSES, type Kind, type Status } from "./shared.ts";

const DAY = 86_400_000;
const ALERTS_PER_DAY = 3;
/** The platform lets one app send few messages a day, so one new mark alerts few students. */
const ALERTS_PER_MARK = 3;
/** A new mark matches students who marked the other side of it. */
const PARTNER: Record<Kind, Kind> = { teammate: "teammate", reviewer: "can_review", can_review: "reviewer" };

/** `login` always comes from the session, never from the request body. */
export async function setMark(db: Db, login: string, projectId: number, kind: Kind, now: number) {
  const { rows } = await db.query<{ status: Status }>(
    `SELECT p.status FROM student_projects p JOIN students s ON s.login = p.login
     WHERE p.login = ? AND p.project_id = ? AND ${VISIBLE}`,
    [login, projectId],
  );
  if (!rows[0] || !MARK_STATUSES[kind].includes(rows[0].status)) return null;
  const expiresAt = now + MARK_DAYS * DAY;
  // Setting an existing mark again renews it.
  await db.query(
    `INSERT INTO marks (login, project_id, kind, created_at, expires_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT DO UPDATE SET expires_at = excluded.expires_at`,
    [login, projectId, kind, now, expiresAt],
  );
  return { expiresAt };
}

export const removeMark = (db: Db, login: string, projectId: number, kind: Kind) =>
  db.query("DELETE FROM marks WHERE login = ? AND project_id = ? AND kind = ?", [login, projectId, kind]);

export async function myMarks(db: Db, login: string, now: number) {
  const { rows } = await db.query<{ projectId: number; title: string; kind: Kind; expiresAt: number }>(
    `SELECT m.project_id AS projectId, j.title, m.kind, m.expires_at AS expiresAt
     FROM marks m JOIN projects j ON j.id = m.project_id WHERE m.login = ? AND m.expires_at > ? ORDER BY m.expires_at`,
    [login, now],
  );
  return rows;
}

export const alertsEnabled = async (db: Db, login: string) =>
  (await db.query("SELECT 1 FROM alerts WHERE login = ?", [login])).rows.length > 0;

export const setAlerts = (db: Db, login: string, enabled: boolean) =>
  db.query(enabled ? "INSERT OR IGNORE INTO alerts (login) VALUES (?)" : "DELETE FROM alerts WHERE login = ?", [login]);

/** Tells matching subscribers about a new mark: at most three messages a day each, never twice for one mark. */
export async function sendAlerts(
  db: Db,
  from: string,
  projectId: number,
  kind: Kind,
  now: number,
  send: (to: string) => Promise<unknown>,
): Promise<number> {
  const source = `${from}:${projectId}:${kind}`;
  const { rows } = await db.query<{ login: string }>(
    `SELECT m.login FROM marks m JOIN alerts a ON a.login = m.login JOIN students s ON s.login = m.login
     WHERE ${VISIBLE} AND m.project_id = ? AND m.kind = ? AND m.expires_at > ? AND m.login <> ?
       AND (SELECT COUNT(*) FROM alerts_sent s WHERE s.login = m.login AND s.at > ?) < ${ALERTS_PER_DAY}
       AND NOT EXISTS (SELECT 1 FROM alerts_sent s WHERE s.login = m.login AND s.source = ?)
     ORDER BY m.created_at LIMIT ${ALERTS_PER_MARK}`,
    [projectId, PARTNER[kind], now, from, now - DAY, source],
  );
  let sent = 0;
  for (const { login } of rows) {
    try {
      await send(login);
    } catch {
      // Alerts are best effort: a refusal or limit must not fail the mark.
      break;
    }
    await db.query("INSERT OR REPLACE INTO alerts_sent (login, source, at) VALUES (?, ?, ?)", [login, source, now]);
    sent++;
  }
  return sent;
}
