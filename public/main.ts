import { connect, launch, theme as launchTheme, type Connection } from "@21id/app/client";
import {
  CONTACTS,
  decodeFilters,
  encodeFilters,
  KINDS,
  MARK_STATUSES,
  NUMBER_FILTERS,
  PAGE_SIZE,
  SORTS,
  STATUSES,
  TEXT_FILTERS,
  type Contact,
  type Filters,
  type Kind,
  type NumberFilter,
  type Status,
  type StudentRow,
  type StudentsPage,
} from "../src/shared.ts";
import { el } from "./dom.ts";
import { LANG_NAMES, LANGS, pickLang, translate, type Key, type Lang } from "./i18n.ts";

interface Meta {
  facets: Record<(typeof TEXT_FILTERS)[number], string[]>;
  projects: { id: number; title: string }[];
  updatedAt: number | null;
  synced: number;
  total: number;
  demo: boolean;
  me: { login: string; synced: boolean };
  marks: { projectId: number; title: string; kind: Kind; expiresAt: number }[];
  alerts: boolean;
  alertsAvailable: boolean;
  contacts: Contact[];
}

const $ = (id: string) => document.getElementById(id)!;
const view = $("view");
const dialog = $("dialog") as HTMLDialogElement;
const RETURN_KEY = "stats:return";

let app: Connection;
let meta: Meta;
let lang: Lang = "en";
let filtersOpen = false;
let moreOpen = false;
const t = (key: Key, values?: Record<string, string | number>) => translate(lang, key, values);
const number = (value: number | null) => (value === null ? "–" : new Intl.NumberFormat("ru-RU").format(value));
const date = (ms: number) =>
  new Date(ms).toLocaleString(lang === "en" ? "en-GB" : "ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

const query = () => new URLSearchParams(location.search);

async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const response = await app.fetch(`/api/${path}`, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as any;
  if (!response.ok) throw Object.assign(new Error(data.error ?? String(response.status)), { code: data.error });
  return data as T;
}

let toastTimer: ReturnType<typeof setTimeout>;
function toast(message: string) {
  const node = $("toast");
  node.textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (node.textContent = ""), 3500);
}
const copy = async (text: string) => {
  // Clipboard can be refused inside a frame: then the text is shown to be selected.
  await navigator.clipboard.writeText(text).then(
    () => toast(t("copied")),
    () => prompt(t("copyLink"), text),
  );
};

function go(params: URLSearchParams, replace = false) {
  history[replace ? "replaceState" : "pushState"](null, "", params.size ? `?${params}` : location.pathname);
  render();
}
const link = (label: string, params: Record<string, string>, props: Record<string, unknown> = {}) => {
  const search = new URLSearchParams(params);
  return el(
    "a",
    {
      ...props,
      href: search.size ? `?${search}` : location.pathname,
      onclick: (event: MouseEvent) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        go(search);
        scrollTo(0, 0);
      },
    },
    label,
  );
};

function setPreference(name: "lang" | "theme", value: string) {
  try {
    localStorage.setItem(`stats:${name}`, value);
  } catch {}
}
const preference = (name: "lang" | "theme") => {
  try {
    return localStorage.getItem(`stats:${name}`);
  } catch {
    return null;
  }
};

function header() {
  const active = query().get("view") ?? "students";
  const tab = (name: Key, value: string) =>
    link(t(name), value === "students" ? {} : { view: value }, {
      "aria-current": active === value || (value === "projects" && active === "project") ? "page" : undefined,
    });
  $("top").replaceChildren(
    el(
      "div",
      { class: "bar" },
      el("span", { class: "brand" }, el("span", { class: "mono" }, "// "), "21 Stats"),
      el("nav", {}, tab("students", "students"), tab("projects", "projects"), tab("mine", "me")),
      el(
        "div",
        { class: "prefs" },
        el(
          "select",
          {
            "aria-label": t("language"),
            onchange: (event: Event) => {
              lang = (event.target as HTMLSelectElement).value as Lang;
              setPreference("lang", lang);
              document.documentElement.lang = lang === "uz_new" ? "uz" : lang;
              render();
            },
          },
          LANGS.map((l) => el("option", { value: l, selected: l === lang }, LANG_NAMES[l])),
        ),
        el(
          "button",
          {
            class: "icon",
            "aria-label": t("theme"),
            title: t("theme"),
            onclick: () => {
              const dark = document.documentElement.classList.toggle("dark");
              setPreference("theme", dark ? "dark" : "light");
            },
          },
          "◐",
        ),
      ),
    ),
    el(
      "p",
      { class: "fresh" },
      meta.demo && el("span", { class: "badge" }, t("demo")),
      meta.updatedAt ? t("updated", { t: date(meta.updatedAt) }) : t("notUpdated"),
      meta.synced < meta.total && ` · ${t("coverage", { n: meta.synced, total: meta.total })}`,
    ),
  );
}

// ---------- Students ----------

const change = (update: (f: Filters) => void, replace = false) => {
  const f = decodeFilters(query());
  f.page = 1;
  update(f);
  go(encodeFilters(f), replace);
};

/** A column filter: a button that opens its choices. */
function popover(key: string, label: string, count: number, ...body: (Node | Node[])[]) {
  return el(
    "details",
    {
      class: "filter",
      "data-key": key,
      name: "filter",
      // Opens to the left when there is no room on the right.
      ontoggle: (event: Event) => {
        const details = event.currentTarget as HTMLDetailsElement;
        const box = details.querySelector<HTMLElement>(".popover")!;
        box.classList.remove("end");
        if (details.open && box.getBoundingClientRect().right > innerWidth) box.classList.add("end");
      },
    },
    el("summary", { class: count ? "on" : undefined }, label, count ? el("span", { class: "count" }, count) : null),
    el("div", { class: "popover" }, ...body),
  );
}

const check = (label: string, checked: boolean, toggle: (on: boolean) => void) =>
  el(
    "label",
    { class: "check" },
    el("input", { type: "checkbox", checked, onchange: (e: Event) => toggle((e.target as HTMLInputElement).checked) }),
    label,
  );
const toggled = <T>(list: T[], value: T, on: boolean) => (on ? [...list, value] : list.filter((v) => v !== value));

function toolbar(f: Filters) {
  const range = (key: NumberFilter) => {
    const [min, max] = f.range[key] ?? [null, null];
    const input = (index: 0 | 1, value: number | null, label: string) =>
      el("input", {
        type: "number",
        inputmode: "numeric",
        "aria-label": `${t(key)}: ${label}`,
        placeholder: label,
        value: value === null ? "" : String(value),
        onchange: (e: Event) =>
          change((next) => {
            const pair: [number | null, number | null] = [...(next.range[key] ?? [null, null])];
            const raw = (e.target as HTMLInputElement).value;
            pair[index] = raw === "" ? null : Number(raw);
            if (pair[0] === null && pair[1] === null) delete next.range[key];
            else next.range[key] = pair;
          }),
      });
    return popover(key, t(key), min !== null || max !== null ? 1 : 0, el("div", { class: "range" }, input(0, min, t("min")), input(1, max, t("max"))));
  };
  const projects = popover(
    "project",
    t("projects"),
    f.projects.length,
    check(t("allProjects"), f.match === "all", (on) => change((n) => (n.match = on ? "all" : "any"))),
    el(
      "div",
      { class: "choices" },
      meta.projects.map((p) => check(p.title, f.projects.includes(p.id), (on) => change((n) => (n.projects = toggled(n.projects, p.id, on))))),
    ),
  );
  const status = popover(
    "status",
    t("status"),
    f.status.length,
    el("div", { class: "choices" }, STATUSES.map((s) => check(t(s), f.status.includes(s), (on) => change((n) => (n.status = toggled<Status>(n.status, s, on)))))),
  );
  const column = (key: (typeof TEXT_FILTERS)[number]) => {
    const chosen = f.text[key] ?? [];
    return popover(
      key,
      t(key),
      chosen.length,
      el(
        "div",
        { class: "choices" },
        (meta.facets[key] ?? []).map((value) =>
          check(value, chosen.includes(value), (on) => change((n) => (n.text[key] = toggled(n.text[key] ?? [], value, on)))),
        ),
      ),
    );
  };
  const hidden = (f.text.pool ? 1 : 0) + NUMBER_FILTERS.filter((key) => f.range[key]).length;
  const active = encodeFilters({ ...f, q: "", page: 1, sort: "xp", desc: true }).size;
  const sort = el(
    "select",
    {
      class: "sort",
      "aria-label": t("sortBy"),
      onchange: (e: Event) => {
        const value = (e.target as HTMLSelectElement).value;
        change((n) => {
          n.sort = value.replace(/^-/, "") as Filters["sort"];
          n.desc = value.startsWith("-");
        });
      },
    },
    SORTS.flatMap((key) => [true, false].map((desc) => el("option", { value: `${desc ? "-" : ""}${key}`, selected: f.sort === key && f.desc === desc }, `${t(key)} ${desc ? "↓" : "↑"}`))),
  );

  let typing: ReturnType<typeof setTimeout>;
  return el(
    "div",
    { class: "toolbar" },
    el(
      "div",
      { class: "searchrow" },
      el("input", {
        type: "search",
        id: "search",
        value: f.q,
        placeholder: t("search"),
        "aria-label": t("search"),
        autocomplete: "off",
        spellcheck: "false",
        oninput: (e: Event) => {
          clearTimeout(typing);
          const value = (e.target as HTMLInputElement).value;
          typing = setTimeout(() => change((n) => (n.q = value.trim()), true), 250);
        },
      }),
      el(
        "button",
        {
          class: "filters-toggle",
          "aria-expanded": String(filtersOpen),
          onclick: () => {
            filtersOpen = !filtersOpen;
            render();
          },
        },
        t("filters"),
        active ? el("span", { class: "count" }, active) : null,
      ),
    ),
    el(
      "div",
      { class: `filterbar${filtersOpen ? " open" : ""}` },
      sort,
      (["campus", "coalition", "wave"] as const).map(column),
      projects,
      status,
      el(
        "button",
        {
          class: "more-toggle",
          "aria-expanded": String(moreOpen),
          onclick: () => {
            moreOpen = !moreOpen;
            render();
          },
        },
        t("moreFilters"),
        hidden ? el("span", { class: "count" }, hidden) : null,
      ),
      el("button", { class: "ghost", onclick: () => go(new URLSearchParams()) }, t("reset")),
      el("button", { class: "ghost", onclick: () => copy(`${location.origin}${location.pathname}?${encodeFilters(f)}`) }, t("copyLink")),
      moreOpen ? el("div", { class: "morebar" }, column("pool"), NUMBER_FILTERS.map(range)) : null,
    ),
  );
}

const chips = (row: StudentRow) =>
  row.current.length
    ? el("span", { class: "chips" }, row.current.map((p) => link(p.title, { view: "project", id: String(p.id) }, { class: "chip", title: t(p.status) })))
    : el("span", { class: "muted" }, "–");

const COLUMNS = ["login", "coalition", "wave", "pool", "level", "xp", "prp", "crp", "coins", "xp3m"] as const;
const cell = (row: StudentRow, key: (typeof COLUMNS)[number]) => {
  const value = row[key];
  return typeof value === "number" ? number(value) : (value ?? "–");
};

function table(f: Filters, rows: StudentRow[]) {
  const head = (key: (typeof COLUMNS)[number]) =>
    el(
      "th",
      { "aria-sort": f.sort === key ? (f.desc ? "descending" : "ascending") : undefined, class: (NUMBER_FILTERS as readonly string[]).includes(key) ? "num" : undefined },
      el(
        "button",
        {
          onclick: () =>
            change((n) => {
              n.desc = n.sort === key ? !n.desc : (NUMBER_FILTERS as readonly string[]).includes(key);
              n.sort = key;
            }),
        },
        t(key),
        f.sort === key ? (f.desc ? " ↓" : " ↑") : "",
      ),
    );
  return el(
    "div",
    { class: "tablewrap" },
    el(
      "table",
      {},
      el("thead", {}, el("tr", {}, COLUMNS.map(head), el("th", {}, t("current")))),
      el(
        "tbody",
        {},
        rows.map((row) =>
          el(
            "tr",
            { class: row.login === meta.me.login ? "self" : undefined },
            COLUMNS.map((key) => el("td", { class: typeof row[key] === "number" ? "num" : key === "login" ? "login" : undefined }, cell(row, key))),
            el("td", {}, chips(row)),
          ),
        ),
      ),
    ),
  );
}

const cards = (rows: StudentRow[]) =>
  el(
    "ul",
    { class: "cards" },
    rows.map((row) =>
      el(
        "li",
        { class: row.login === meta.me.login ? "card self" : "card" },
        el("div", { class: "cardhead" }, el("strong", { class: "login" }, row.login), el("span", { class: "badge" }, `${t("level")} ${row.level ?? "–"}`)),
        el("p", { class: "muted" }, [row.coalition, row.wave, row.pool].filter(Boolean).join(" · ")),
        el(
          "dl",
          {},
          (["xp", "xp3m", "prp", "crp", "coins"] as const).map((key) => el("div", {}, el("dt", {}, t(key)), el("dd", {}, number(row[key])))),
        ),
        chips(row),
      ),
    ),
  );

let request = 0;
async function studentsView() {
  const f = decodeFilters(query());
  const id = ++request;
  // The toolbar is kept while results load, so typing and open filters are not interrupted.
  const openKey = view.querySelector<HTMLDetailsElement>("details[open]")?.dataset.key;
  const focused = document.activeElement?.id === "search";
  const bar = toolbar(f);
  const results = view.querySelector(".results") ?? el("div", { class: "results" }, el("p", { class: "state" }, t("loading")));
  if (openKey) bar.querySelector<HTMLDetailsElement>(`[data-key="${openKey}"]`)!.open = true;
  const typed = view.querySelector<HTMLInputElement>("#search")?.value;
  view.replaceChildren(bar, results);
  if (focused) {
    const input = bar.querySelector<HTMLInputElement>("#search")!;
    if (typed !== undefined) input.value = typed;
    input.focus();
  }
  const data = await api<StudentsPage>(`students?${encodeFilters(f)}`);
  if (id !== request || (query().get("view") ?? "students") !== "students") return;
  const pages = Math.max(1, Math.ceil(data.total / PAGE_SIZE));
  const step = (to: number, label: Key) =>
    el(
      "button",
      {
        disabled: to < 1 || to > pages,
        onclick: () => {
          change((n) => (n.page = to));
          scrollTo(0, 0);
        },
      },
      t(label),
    );
  results.replaceChildren(
    el("p", { class: "muted", role: "status" }, t("found", { n: number(data.total) })),
    ...(data.total
      ? [table(f, data.rows), cards(data.rows), el("div", { class: "pager" }, step(data.page - 1, "prev"), el("span", {}, `${data.page} / ${pages}`), step(data.page + 1, "next"))]
      : [el("p", { class: "state" }, t("nothing"))]),
  );
}

// ---------- Projects ----------

interface CatalogueItem {
  id: number;
  title: string;
  xp: number | null;
  now: number;
  finished: number;
  teammate: number;
  reviewer: number;
  can_review: number;
}

async function projectsView() {
  const { projects } = await api<{ projects: CatalogueItem[] }>("projects");
  const list = el("ul", { class: "grid" });
  const show = (needle: string) =>
    list.replaceChildren(
      ...projects
        .filter((p) => p.title.toLowerCase().includes(needle.toLowerCase()))
        .map((p) =>
          el(
            "li",
            { class: "card" },
            el("h2", {}, link(p.title, { view: "project", id: String(p.id) })),
            el("p", { class: "muted" }, `${t("doing")}: ${p.now} · ${t("finished")}: ${p.finished}`, p.xp ? ` · ${t("xpReward", { n: p.xp })}` : ""),
            el("p", { class: "chips" }, KINDS.filter((k) => p[k]).map((k) => el("span", { class: "badge" }, `${t(k)}: ${p[k]}`))),
          ),
        ),
    );
  show("");
  view.replaceChildren(
    el("input", { type: "search", placeholder: t("findProject"), "aria-label": t("findProject"), oninput: (e: Event) => show((e.target as HTMLInputElement).value) }),
    list,
  );
}

interface ProjectData {
  project: { id: number; title: string; description: string | null; xp: number | null };
  now: { total: number; rows: { login: string; status: Status }[] };
  finished: { total: number; rows: { login: string; percentage: number | null }[] };
  marks: { login: string; kind: Kind; expiresAt: number }[];
  myStatus: Status | null;
}

async function reload() {
  meta = await api<Meta>("meta");
  render();
}

async function mark(projectId: number, kind: Kind, on: boolean) {
  if (on) await api("marks", "PUT", { projectId, kind });
  else await api(`marks?projectId=${projectId}&kind=${kind}`, "DELETE");
  await reload();
}
const act = (work: () => Promise<unknown>) => (event: Event) => {
  const button = event.currentTarget as HTMLButtonElement;
  button.disabled = true;
  work()
    .catch(() => toast(t("failed")))
    .finally(() => (button.disabled = false));
};

async function contactDialog(login: string, projectId: number, title: string) {
  const close = el("button", { class: "ghost", onclick: () => dialog.close() }, t("close"));
  const copyLogin = el("button", { onclick: () => copy(login) }, t("copyLogin"));
  dialog.replaceChildren(el("h2", {}, t("contactTitle", { login, project: title })), el("p", { class: "muted" }, t("loading")), close);
  dialog.showModal();
  const show = (...body: Node[]) => dialog.replaceChildren(el("h2", {}, t("contactTitle", { login, project: title })), ...body, el("div", { class: "actions" }, copyLogin, close));
  try {
    const { reachable } = await api<{ reachable: boolean }>(`contact/${login}`);
    if (!reachable) return show(el("p", {}, t("noAccount", { login })));
    // One key per dialog: a second click of the same message is not sent twice.
    const keys = new Map<Contact, string>();
    show(
      el("p", { class: "muted" }, t("contactHelp")),
      el(
        "div",
        { class: "actions column" },
        CONTACTS.filter((c) => meta.contacts.includes(c)).map((kind) =>
          el(
            "button",
            {
              class: "primary",
              onclick: async () => {
                const key = keys.get(kind) ?? crypto.randomUUID();
                keys.set(kind, key);
                try {
                  await api("contact", "POST", { login, projectId, kind, key });
                  dialog.close();
                  toast(t("sent"));
                } catch (error: any) {
                  toast(t(String(error.code).startsWith("limit_") ? "limit" : "failed"));
                }
              },
            },
            t(`t_${kind}`),
          ),
        ),
      ),
    );
  } catch {
    show(el("p", {}, t("failed")));
  }
}

async function projectView(id: number) {
  const data = await api<ProjectData>(`projects/${id}`);
  const { project } = data;
  const person = (login: string, note?: string) =>
    el(
      "li",
      {},
      el("span", { class: "login" }, login),
      note ? el("span", { class: "muted" }, note) : null,
      login === meta.me.login ? null : el("button", { class: "small", onclick: () => contactDialog(login, project.id, project.title) }, t("contact")),
    );
  const section = (title: string, total: number, shown: number, items: HTMLElement[]) =>
    el(
      "section",
      { class: "card" },
      el("h2", {}, title, el("span", { class: "count" }, total)),
      items.length ? el("ul", { class: "people" }, items) : el("p", { class: "muted" }, t("nobody")),
      total > shown ? el("p", { class: "muted" }, t("more", { n: shown, total })) : null,
    );

  const mine = KINDS.flatMap((kind) => {
    const set = data.marks.find((m) => m.kind === kind && m.login === meta.me.login);
    if (!set && !(data.myStatus && MARK_STATUSES[kind].includes(data.myStatus))) return [];
    return [
      el(
        "div",
        { class: "mark" },
        el("button", { class: set ? "primary" : undefined, "aria-pressed": String(!!set), onclick: act(() => mark(project.id, kind, !set)) }, set ? "✓ " : "+ ", t(kind)),
        set ? el("span", { class: "muted" }, t("until", { t: date(set.expiresAt) })) : null,
        set && data.myStatus && MARK_STATUSES[kind].includes(data.myStatus) ? el("button", { class: "small", onclick: act(() => mark(project.id, kind, true)) }, t("renew")) : null,
      ),
    ];
  });

  view.replaceChildren(
    el("p", {}, link(`← ${t("projects")}`, { view: "projects" })),
    el("h1", {}, project.title),
    project.description ? el("p", { class: "muted" }, project.description) : "",
    el(
      "section",
      { class: "card" },
      el("h2", {}, t("yourMarks")),
      // Said before any mark can be set: setting one writes to others.
      mine.length && meta.alertsAvailable ? el("p", { class: "notice" }, t("marksNotify")) : "",
      mine.length ? el("div", { class: "marks" }, mine) : el("p", { class: "muted" }, t("notYours")),
      mine.length ? el("p", { class: "muted small-text" }, t("marksHelp")) : "",
    ),
    el(
      "div",
      { class: "grid" },
      KINDS.map((kind) => {
        const list = data.marks.filter((m) => m.kind === kind);
        return section(t(kind), list.length, list.length, list.map((m) => person(m.login, t("until", { t: date(m.expiresAt) }))));
      }),
      section(t("doing"), data.now.total, data.now.rows.length, data.now.rows.map((r) => person(r.login, t(r.status)))),
      section(t("finished"), data.finished.total, data.finished.rows.length, data.finished.rows.map((r) => person(r.login, r.percentage === null ? undefined : `${r.percentage}%`))),
    ),
  );
}

function meView() {
  view.replaceChildren(
    el("h1", {}, t("mine")),
    el(
      "section",
      { class: "card" },
      meta.marks.length
        ? el(
            "ul",
            { class: "people" },
            meta.marks.map((m) =>
              el(
                "li",
                {},
                link(m.title, { view: "project", id: String(m.projectId) }),
                el("span", { class: "muted" }, `${t(m.kind)} · ${t("until", { t: date(m.expiresAt) })}`),
                el("button", { class: "small", onclick: act(() => mark(m.projectId, m.kind, true)) }, t("renew")),
                el("button", { class: "small ghost", onclick: act(() => mark(m.projectId, m.kind, false)) }, t("remove")),
              ),
            ),
          )
        : el("p", { class: "muted" }, t("noMarks")),
      el("p", { class: "muted small-text" }, t("marksHelp")),
    ),
    meta.alertsAvailable
      ? el(
          "section",
          { class: "card" },
          check(t("alerts"), meta.alerts, (on) => {
            api("alerts", "PUT", { enabled: on })
              .then(reload)
              .catch(() => toast(t("failed")));
          }),
          el("p", { class: "muted small-text" }, t("alertsHelp")),
        )
      : "",
  );
}

async function render() {
  header();
  const name = query().get("view") ?? "students";
  view.dataset.view = name;
  try {
    if (name === "projects") await projectsView();
    else if (name === "project") await projectView(Number(query().get("id")));
    else if (name === "me") meView();
    else await studentsView();
  } catch {
    view.replaceChildren(el("p", { class: "state" }, t("failed")), el("button", { onclick: () => render() }, t("retry")));
  }
}

async function start() {
  // Sign-in on the app's own domain leaves the page: keep the saved filters of the link.
  const saved = sessionStorage.getItem(RETURN_KEY);
  const returning = query().has("code") || query().has("error");
  if (!returning) sessionStorage.setItem(RETURN_KEY, location.search);
  const launched = await launch();
  const wanted = preference("theme") ?? launchTheme();
  document.documentElement.classList.toggle("dark", wanted === "dark");
  lang = pickLang(preference("lang"), launched?.lang, navigator.language);
  document.documentElement.lang = lang === "uz_new" ? "uz" : lang;

  // A direct visit must ask for the permissions that contacting uses.
  const connection = await connect({ scope: "openid directory:read messages:send" });
  if (!connection) return;
  app = connection;
  if (returning && saved) history.replaceState(null, "", location.pathname + saved);
  meta = await api<Meta>("meta");
  window.addEventListener("popstate", () => render());
  // Open filters close on a click elsewhere or Escape.
  const closeFilters = (keep?: Element | null) => view.querySelectorAll<HTMLDetailsElement>("details[open]").forEach((d) => d !== keep && (d.open = false));
  window.addEventListener("click", (e) => closeFilters((e.target as Element).closest?.("details")));
  window.addEventListener("keydown", (e) => e.key === "Escape" && closeFilters());
  await render();
}

start().catch((error) => {
  view.replaceChildren(el("p", { class: "state" }, t(error?.code === "no_access" ? "noAccess" : "signIn")), el("button", { class: "primary", onclick: () => location.reload() }, t("retry")));
});
