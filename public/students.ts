/** The first page: campus overview, filters, saved views and the table (cards on a phone). */
import type { Stats } from "../src/query.ts";
import {
  decodeFilters,
  encodeFilters,
  noFilters,
  NUMBER_FILTERS,
  PAGE_SIZE,
  SORTS,
  STATUSES,
  TEXT_FILTERS,
  type Filters,
  type NumberFilter,
  type Status,
  type StudentRow,
  type StudentsPage,
} from "../src/shared.ts";
import { $, api, change, copy, empty, go, link, number, open, query, skeleton, state, store, stored, t, viewName } from "./core.ts";
import { el } from "./dom.ts";
import type { Key } from "./i18n.ts";
import { icon, type IconName } from "./icons.ts";
import { countUp, flip, positions } from "./motion.ts";
import { avatar, cityName, emblem, preview } from "./people.ts";

// ---------- Overview ----------

let overviewCache: { campus: string; data: Stats } | undefined;

const chosenCampus = (f: Filters) => (f.text.campus?.length === 1 ? f.text.campus[0]! : "");

function overview(f: Filters) {
  const campus = chosenCampus(f);
  const box = el("section", { class: "overview", "aria-label": t("overview") });
  const draw = (data: Stats) => {
    const all = data.campuses.reduce((sum, c) => sum + c.students, 0);
    const pick = (name: string, label: string, count: number) =>
      el(
        "button",
        {
          class: "campus",
          "aria-pressed": String(name ? campus === name : !f.text.campus?.length),
          onclick: () =>
            change((n) => {
              if (name) n.text.campus = [name];
              else delete n.text.campus;
            }),
        },
        name ? emblem(name, 28) : el("span", { class: "emblem initials" }, icon("users", 16)),
        el("span", {}, el("b", {}, label), el("span", { class: "mono" }, number(count))),
      );
    const stat = (key: "students" | "active" | "inProgress" | "teammates", label: Key, name: IconName, action?: () => void) => {
      const value = el("strong", { class: "mono" });
      countUp(value, key, data[key], number);
      return el(action ? "button" : "div", { class: "stat tilt", onclick: action }, el("span", { class: "statlabel" }, icon(name), t(label)), value);
    };
    const peak = Math.max(1, ...data.levels.map((l) => l.n));
    const busiest = Math.max(1, ...data.top.map((p) => p.n));
    box.replaceChildren(
      el("div", { class: "campuses", role: "group", "aria-label": t("campus") }, pick("", t("everyCampus"), all), data.campuses.map((c) => pick(c.name, cityName(c.name), c.students))),
      el(
        "div",
        { class: "stats" },
        stat("students", "students", "users"),
        stat("active", "activeStudents", "activity"),
        stat("inProgress", "projectsNow", "hammer", () => change((n) => (n.status = ["REGISTERED", "IN_PROGRESS", "IN_REVIEWS"]))),
        stat("teammates", "teammate", "handshake", () => open({ view: "projects", show: "marks" })),
      ),
      el(
        "div",
        { class: "charts" },
        el(
          "figure",
          { class: "chart" },
          el("figcaption", {}, t("levels")),
          el(
            "div",
            { class: "histogram" },
            data.levels.map((l, i) =>
              el(
                "button",
                {
                  style: `--h:${(l.n / peak).toFixed(3)};--i:${i}`,
                  "aria-label": `${t("level")} ${l.level}: ${l.n}`,
                  title: `${t("level")} ${l.level}: ${l.n}`,
                  onclick: () => change((n) => (n.range.level = [l.level, l.level])),
                },
                el("i"),
                el("span", {}, l.level),
              ),
            ),
          ),
        ),
        el(
          "figure",
          { class: "chart" },
          el("figcaption", {}, t("busiest")),
          el(
            "ol",
            { class: "bars" },
            data.top.map((p, i) =>
              el("li", { style: `--w:${(p.n / busiest).toFixed(3)};--i:${i}` }, link({ view: "project", id: String(p.id) }, {}, el("i"), el("span", {}, p.title), el("b", { class: "mono" }, number(p.n)))),
            ),
          ),
        ),
      ),
    );
  };
  if (overviewCache?.campus === campus) draw(overviewCache.data);
  else {
    if (overviewCache) draw(overviewCache.data);
    else box.append(skeleton(1, 44), skeleton(3, 150));
    api<Stats>(`overview${campus ? `?campus=${encodeURIComponent(campus)}` : ""}`)
      .then((data) => {
        overviewCache = { campus, data };
        draw(data);
      })
      // The table below works without the numbers.
      .catch(() => box.remove());
  }
  return box;
}

// ---------- Filters ----------

let filtersOpen = false;
let moreOpen = false;

const setFiltersOpen = (on: boolean) => {
  filtersOpen = on;
  document.documentElement.classList.toggle("sheet-open", on);
  void state.render();
};
export const closeFilterSheet = () => {
  filtersOpen = false;
  document.documentElement.classList.remove("sheet-open");
};

/** A column filter: a button that opens its choices. */
function popover(key: string, label: string | Node, count: number, ...body: (Node | Node[])[]) {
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
  el("label", { class: "check" }, el("input", { type: "checkbox", checked, onchange: (e: Event) => toggle((e.target as HTMLInputElement).checked) }), label);
const toggled = <T>(list: T[], value: T, on: boolean) => (on ? [...list, value] : list.filter((v) => v !== value));

let typing: ReturnType<typeof setTimeout>;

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
    el("div", { class: "choices" }, state.meta.projects.map((p) => check(p.title, f.projects.includes(p.id), (on) => change((n) => (n.projects = toggled(n.projects, p.id, on)))))),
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
      el("div", { class: "choices" }, (state.meta.facets[key] ?? []).map((value) => check(value, chosen.includes(value), (on) => change((n) => (n.text[key] = toggled(n.text[key] ?? [], value, on)))))),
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
        void change((n) => {
          n.sort = value.replace(/^-/, "") as Filters["sort"];
          n.desc = value.startsWith("-");
        });
      },
    },
    SORTS.flatMap((key) => [true, false].map((desc) => el("option", { value: `${desc ? "-" : ""}${key}`, selected: f.sort === key && f.desc === desc }, `${t(key)} ${desc ? "↓" : "↑"}`))),
  );

  return el(
    "div",
    { class: "toolbar" },
    el(
      "div",
      { class: "searchrow" },
      el(
        "label",
        { class: "searchbox" },
        icon("search"),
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
      ),
      el(
        "button",
        { class: "filters-toggle", "aria-expanded": String(filtersOpen), onclick: () => setFiltersOpen(true) },
        icon("sliders-horizontal"),
        t("filters"),
        active ? el("span", { class: "count" }, active) : null,
      ),
    ),
    filtersOpen ? el("div", { class: "scrim", onclick: () => setFiltersOpen(false) }) : null,
    el(
      "div",
      { class: `filterbar${filtersOpen ? " open" : ""}` },
      el("div", { class: "sheethead" }, el("h2", {}, t("filters")), el("button", { class: "iconbutton", "aria-label": t("close"), onclick: () => setFiltersOpen(false) }, icon("x", 18))),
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
            void state.render();
          },
        },
        t("moreFilters"),
        hidden ? el("span", { class: "count" }, hidden) : null,
      ),
      moreOpen ? el("div", { class: "morebar" }, column("pool"), NUMBER_FILTERS.map(range)) : null,
      el("button", { class: "ghost", onclick: () => go(new URLSearchParams()) }, t("reset")),
      el("button", { class: "primary apply", onclick: () => setFiltersOpen(false) }, t("showResults")),
    ),
  );
}

// ---------- Saved views and columns ----------

interface SavedView {
  name: string;
  query: string;
}

const preset = (update: (f: Filters) => void) => {
  const f = noFilters();
  update(f);
  return String(encodeFilters(f));
};

function views(f: Filters) {
  const current = String(encodeFilters({ ...f, page: 1 }));
  const saved = stored<SavedView[]>("views", []);
  const chip = (name: string, value: string, remove?: () => void) =>
    el(
      "span",
      { class: `viewchip${current === value ? " on" : ""}` },
      el("button", { "aria-pressed": String(current === value), onclick: () => go(new URLSearchParams(value)) }, name),
      remove ? el("button", { class: "remove", "aria-label": `${t("remove")}: ${name}`, onclick: remove }, icon("x", 13)) : null,
    );
  const save = () => {
    const dialog = $<HTMLDialogElement>("dialog");
    const input = el("input", { type: "text", maxlength: 30, "aria-label": t("viewName"), placeholder: t("viewName"), required: true });
    dialog.replaceChildren(
      el(
        "form",
        {
          method: "dialog",
          onsubmit: () => {
            const name = input.value.trim();
            if (!name) return;
            store("views", [...saved.filter((v) => v.name !== name), { name, query: current }]);
            void state.render();
          },
        },
        el("h2", {}, t("saveView")),
        el("p", { class: "muted" }, t("saveViewHelp")),
        input,
        el("div", { class: "actions" }, el("button", { type: "button", class: "ghost", onclick: () => dialog.close() }, t("close")), el("button", { class: "primary" }, t("save"))),
      ),
    );
    dialog.showModal();
    input.focus();
  };
  return el(
    "div",
    { class: "views", role: "group", "aria-label": t("views") },
    chip(t("everyone"), ""),
    chip(t("mostActive"), preset((n) => (n.sort = "xp3m"))),
    chip(t("inReviews"), preset((n) => (n.status = ["IN_REVIEWS"]))),
    saved.map((v) =>
      chip(v.name, v.query, () => {
        store("views", saved.filter((other) => other.name !== v.name));
        void state.render();
      }),
    ),
    el("button", { class: "ghost small", onclick: save }, icon("bookmark", 14), t("saveView")),
  );
}

const COLUMNS = ["campus", "coalition", "wave", "pool", "level", "xp", "xp3m", "prp", "crp", "coins", "current"] as const;
type Column = (typeof COLUMNS)[number];
const DEFAULT_HIDDEN: Column[] = ["campus", "pool"];
const hiddenColumns = () => stored<Column[]>("hidden", DEFAULT_HIDDEN);

function columnChooser() {
  const hidden = hiddenColumns();
  return popover(
    "columns",
    el("span", { class: "withicon" }, icon("columns-3"), t("columns")),
    0,
    el(
      "div",
      { class: "choices" },
      COLUMNS.map((key) =>
        check(t(key), !hidden.includes(key), (on) => {
          store("hidden", toggled(hiddenColumns(), key, !on));
          void state.render();
        }),
      ),
    ),
  );
}

// ---------- Results ----------

const numeric = (key: string) => (NUMBER_FILTERS as readonly string[]).includes(key);
const sortable = (key: string): key is Filters["sort"] => (SORTS as readonly string[]).includes(key);

const chips = (row: StudentRow) =>
  row.current.length
    ? el("span", { class: "chips" }, row.current.map((p) => link({ view: "project", id: String(p.id) }, { class: "chip", title: t(p.status) }, p.title)))
    : el("span", { class: "muted" }, "–");

function table(f: Filters, rows: StudentRow[]) {
  const hidden = hiddenColumns();
  const columns = ["login" as const, ...COLUMNS.filter((c) => !hidden.includes(c))];
  const head = (key: "login" | Column) =>
    el(
      "th",
      { "aria-sort": f.sort === key ? (f.desc ? "descending" : "ascending") : undefined, class: numeric(key) ? "num" : undefined },
      sortable(key)
        ? el(
            "button",
            {
              "data-sort": key,
              onclick: () =>
                change((n) => {
                  n.desc = n.sort === key ? !n.desc : numeric(key);
                  n.sort = key;
                }),
            },
            t(key),
            f.sort === key ? icon(f.desc ? "arrow-down" : "arrow-up", 13) : null,
          )
        : t(key),
    );
  const cell = (row: StudentRow, key: "login" | Column) => {
    if (key === "login")
      return el("td", { class: "login" }, el("button", { class: "who", onclick: () => preview(row.login, row) }, avatar(row.login), el("span", { class: "mono" }, row.login)));
    if (key === "current") return el("td", {}, chips(row));
    if (key === "campus") return el("td", {}, row.campus ? el("span", { class: "place" }, emblem(row.campus, 16), cityName(row.campus)) : "–");
    const value = row[key];
    return el("td", { class: numeric(key) ? "num mono" : undefined }, typeof value === "number" ? number(value) : (value ?? "–"));
  };
  return el(
    "div",
    { class: "tablewrap" },
    el(
      "table",
      {},
      el("thead", {}, el("tr", {}, columns.map(head))),
      el(
        "tbody",
        {},
        rows.map((row) =>
          el(
            "tr",
            {
              class: row.login === state.meta.me.login ? "self" : undefined,
              "data-flip": row.login,
              onclick: (e: Event) => {
                if (!(e.target as Element).closest("a, button") && !getSelection()?.toString()) void preview(row.login, row);
              },
            },
            columns.map((key) => cell(row, key)),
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
        { class: row.login === state.meta.me.login ? "card self reveal" : "card reveal", "data-flip": row.login },
        el(
          "button",
          { class: "who", onclick: () => preview(row.login, row) },
          avatar(row.login),
          el("span", {}, el("strong", { class: "mono" }, row.login), el("span", { class: "muted" }, [row.coalition, row.wave].filter(Boolean).join(" · "))),
          el("span", { class: "badge" }, `${t("level")} ${row.level ?? "–"}`),
        ),
        el("dl", {}, (["xp", "xp3m", "prp", "crp"] as const).map((key) => el("div", {}, el("dt", {}, t(key)), el("dd", { class: "mono" }, number(row[key]))))),
        row.current.length ? chips(row) : null,
      ),
    ),
  );

let request = 0;

export async function studentsView(view: HTMLElement) {
  const f = decodeFilters(query());
  const id = ++request;
  // Results stay while the next ones load, so typing and open filters are not interrupted.
  const openKey = view.querySelector<HTMLDetailsElement>("details[open]")?.dataset.key;
  const focusedSort = (document.activeElement as HTMLElement | null)?.dataset?.sort;
  const focused = document.activeElement?.id === "search";
  const typed = view.querySelector<HTMLInputElement>("#search")?.value;
  const bar = toolbar(f);
  const results = view.querySelector<HTMLElement>(".results") ?? el("div", { class: "results" }, skeleton(8, 44));
  const tools = el("div", { class: "tools" }, views(f), el("div", { class: "tabletools" }, columnChooser(), el("button", { class: "ghost", onclick: () => copy(`${location.origin}${location.pathname}?${encodeFilters(f)}`) }, icon("link"), t("copyLink"))));
  if (openKey) {
    const same = bar.querySelector<HTMLDetailsElement>(`[data-key="${openKey}"]`) ?? tools.querySelector<HTMLDetailsElement>(`[data-key="${openKey}"]`);
    if (same) same.open = true;
  }
  view.replaceChildren(overview(f), bar, tools, results);
  if (focused) {
    const input = bar.querySelector<HTMLInputElement>("#search")!;
    if (typed !== undefined) input.value = typed;
    input.focus({ preventScroll: true });
  }
  const data = await api<StudentsPage>(`students?${encodeFilters(f)}`);
  if (id !== request || viewName() !== "students") return;
  const pages = Math.max(1, Math.ceil(data.total / PAGE_SIZE));
  const step = (to: number, label: Key, name: IconName) =>
    el(
      "button",
      {
        disabled: to < 1 || to > pages,
        "aria-label": t(label),
        onclick: () => {
          void change((n) => (n.page = to));
          view.querySelector(".tools")?.scrollIntoView();
        },
      },
      icon(name),
      t(label),
    );
  const before = positions(results);
  const left = results.querySelector(".tablewrap")?.scrollLeft ?? 0;
  results.replaceChildren(
    el("p", { class: "muted found", role: "status" }, t("found", { n: number(data.total) })),
    ...(data.total
      ? [
          table(f, data.rows),
          cards(data.rows),
          el("div", { class: "pager" }, step(data.page - 1, "prev", "arrow-left"), el("span", { class: "mono" }, `${data.page} / ${pages}`), step(data.page + 1, "next", "arrow-right")),
        ]
      : [empty(t("nothing"), t("nothingHint"), el("button", { class: "primary", onclick: () => go(new URLSearchParams()) }, t("reset")))]),
  );
  const wrap = results.querySelector(".tablewrap");
  if (wrap) wrap.scrollLeft = left;
  if (focusedSort) results.querySelector<HTMLElement>(`[data-sort="${focusedSort}"]`)?.focus({ preventScroll: true });
  flip(results, before);
}
