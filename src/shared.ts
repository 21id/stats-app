/** Types and filter encoding used by the server and the page. */

export const STATUSES = ["ASSIGNED", "REGISTERED", "IN_PROGRESS", "IN_REVIEWS", "ACCEPTED", "FAILED"] as const;
export type Status = (typeof STATUSES)[number];
export const CURRENT: readonly Status[] = ["REGISTERED", "IN_PROGRESS", "IN_REVIEWS"];

export const KINDS = ["teammate", "reviewer", "can_review"] as const;
export type Kind = (typeof KINDS)[number];
/** Project statuses in which a student may set each mark. */
export const MARK_STATUSES: Record<Kind, readonly Status[]> = {
  teammate: ["ASSIGNED", "REGISTERED", "IN_PROGRESS", "FAILED"],
  reviewer: ["IN_PROGRESS", "IN_REVIEWS"],
  can_review: ["ACCEPTED"],
};
export const MARK_DAYS = 14;

export const CONTACTS = ["teammate", "review", "question"] as const;
export type Contact = (typeof CONTACTS)[number];

export const TEXT_FILTERS = ["campus", "coalition", "wave", "pool"] as const;
export const NUMBER_FILTERS = ["level", "xp", "prp", "crp", "coins", "xp3m"] as const;
export const SORTS = ["login", ...TEXT_FILTERS, ...NUMBER_FILTERS] as const;
export type TextFilter = (typeof TEXT_FILTERS)[number];
export type NumberFilter = (typeof NUMBER_FILTERS)[number];
export const PAGE_SIZE = 50;

export interface Filters {
  q: string;
  text: Partial<Record<TextFilter, string[]>>;
  range: Partial<Record<NumberFilter, [number | null, number | null]>>;
  projects: number[];
  status: Status[];
  /** Whether a student needs one of the chosen projects or all of them. */
  match: "any" | "all";
  sort: (typeof SORTS)[number];
  desc: boolean;
  page: number;
}

export const noFilters = (): Filters => ({
  q: "",
  text: {},
  range: {},
  projects: [],
  status: [],
  match: "any",
  sort: "xp",
  desc: true,
  page: 1,
});

/** Filters as a query string; defaults are left out, so saved links stay short. */
export function encodeFilters(f: Filters): URLSearchParams {
  const out = new URLSearchParams();
  if (f.q) out.set("q", f.q);
  for (const key of TEXT_FILTERS) for (const value of f.text[key] ?? []) out.append(key, value);
  for (const key of NUMBER_FILTERS) {
    const [min, max] = f.range[key] ?? [null, null];
    if (min !== null) out.set(`${key}_min`, String(min));
    if (max !== null) out.set(`${key}_max`, String(max));
  }
  for (const id of f.projects) out.append("project", String(id));
  for (const status of f.status) out.append("status", status);
  if (f.match === "all") out.set("match", "all");
  if (f.sort !== "xp" || !f.desc) out.set("sort", `${f.desc ? "-" : ""}${f.sort}`);
  if (f.page > 1) out.set("page", String(f.page));
  return out;
}

/** Reads a query string; anything unknown or malformed is ignored. */
export function decodeFilters(query: URLSearchParams): Filters {
  const f = noFilters();
  f.q = (query.get("q") ?? "").slice(0, 64);
  for (const key of TEXT_FILTERS) {
    const values = query.getAll(key).filter(Boolean).slice(0, 100);
    if (values.length) f.text[key] = values;
  }
  const number = (name: string) => {
    const raw = query.get(name);
    return raw && Number.isFinite(Number(raw)) ? Number(raw) : null;
  };
  for (const key of NUMBER_FILTERS) {
    const min = number(`${key}_min`);
    const max = number(`${key}_max`);
    if (min !== null || max !== null) f.range[key] = [min, max];
  }
  f.projects = query.getAll("project").map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 20);
  f.status = query.getAll("status").filter((s): s is Status => (STATUSES as readonly string[]).includes(s));
  f.match = query.get("match") === "all" ? "all" : "any";
  const sort = query.get("sort");
  if (sort) {
    const name = sort.replace(/^-/, "");
    if ((SORTS as readonly string[]).includes(name)) {
      f.sort = name as Filters["sort"];
      f.desc = sort.startsWith("-");
    }
  }
  f.page = Math.max(1, Math.floor(number("page") ?? 1));
  return f;
}

export interface ProjectRef {
  id: number;
  title: string;
  status: Status;
}
export interface StudentRow {
  login: string;
  campus: string | null;
  coalition: string | null;
  wave: string | null;
  pool: string | null;
  level: number | null;
  xp: number | null;
  prp: number | null;
  crp: number | null;
  coins: number | null;
  xp3m: number | null;
  syncedAt: number | null;
  current: ProjectRef[];
}
export interface StudentsPage {
  total: number;
  page: number;
  rows: StudentRow[];
}
