/** Project catalogue, one project, matching and the student's own marks. */
import type { CatalogueItem as Item, Matches, Person, ProjectData } from "../src/query.ts";
import { CURRENT, KINDS, MARK_STATUSES, type Kind, type Status } from "../src/shared.ts";
import { act, api, date, empty, go, link, number, query, reload, skeleton, state, t, toast, viewName } from "./core.ts";
import { el } from "./dom.ts";
import { icon } from "./icons.ts";
import { personCard, statusBadge } from "./people.ts";
import { reveal } from "./motion.ts";

const isCurrent = (status: string | null) => (CURRENT as readonly string[]).includes(status ?? "");

/** Shows placeholders only when the view has nothing of its own yet. */
function waiting(view: HTMLElement, count: number, height: number) {
  if (view.dataset.filled !== viewName() + query().get("id")) view.replaceChildren(skeleton(count, height));
}
const filled = (view: HTMLElement, ...nodes: (Node | string)[]) => {
  view.dataset.filled = viewName() + query().get("id");
  view.replaceChildren(...nodes);
  reveal(view);
};
/** A slow answer must not replace a newer draw, of this page or of another. */
const here = () => state.draws;

const counts = (p: Item) =>
  el(
    "p",
    { class: "chips" },
    KINDS.filter((k) => p[k]).map((k) => el("span", { class: `badge ${k}` }, `${t(k)}: ${p[k]}`)),
  );

const projectCard = (p: Item) =>
  el(
    "li",
    { class: `projectcard tilt reveal${isCurrent(p.mine) ? " mine" : ""}` },
    link(
      { view: "project", id: String(p.id) },
      {},
      el("span", { class: "cardtop" }, el("h3", {}, p.title), p.xp ? el("span", { class: "mono muted" }, t("xpReward", { n: number(p.xp) })) : null),
      p.mine ? statusBadge(p.mine as Status) : null,
      el("span", { class: "muted" }, `${t("doing")}: ${p.now} · ${t("finished")}: ${p.finished}`),
      counts(p),
    ),
  );

let shownFilter = "";

export async function projectsView(view: HTMLElement) {
  waiting(view, 8, 110);
  const at = here();
  const { projects } = await api<{ projects: Item[] }>("projects");
  if (at !== here()) return;
  const show = query().get("show") ?? "all";
  const mine = projects.filter((p) => isCurrent(p.mine));
  const list = el("ul", { class: "grid" });
  const nothing = el("div");
  const draw = (needle: string) => {
    shownFilter = needle;
    const found = projects.filter(
      (p) =>
        p.title.toLowerCase().includes(needle.toLowerCase()) && (show !== "mine" || p.mine) && (show !== "marks" || p.teammate || p.reviewer || p.can_review),
    );
    list.replaceChildren(...found.map(projectCard));
    nothing.replaceChildren(found.length ? "" : empty(t("noProjects"), t("noProjectsHint")));
    reveal(list);
  };
  const tab = (value: string, label: string) =>
    el("button", { "aria-pressed": String(show === value), onclick: () => go(new URLSearchParams(value === "all" ? { view: "projects" } : { view: "projects", show: value }), true) }, label);
  const input = el("input", { type: "search", value: shownFilter, placeholder: t("findProject"), "aria-label": t("findProject"), oninput: (e: Event) => draw((e.target as HTMLInputElement).value) });
  draw(shownFilter);
  filled(
    view,
    el(
      "header",
      { class: "lead rise" },
      el("div", {}, el("h1", {}, t("findPartner")), el("p", { class: "muted" }, t("findPartnerHint"))),
      link({ view: "match" }, { class: "button primary" }, icon("handshake"), t("matching")),
    ),
    mine.length ? el("section", {}, el("h2", {}, t("yourCurrent")), el("ul", { class: "grid" }, mine.map(projectCard))) : "",
    el(
      "section",
      {},
      el("div", { class: "catalogbar" }, el("h2", {}, t("catalogue")), el("div", { class: "segmented" }, tab("all", t("all")), tab("marks", t("withMarks")), tab("mine", t("yours"))), el("label", { class: "searchbox" }, icon("search"), input)),
      list,
      nothing,
    ),
  );
}

async function mark(projectId: number, kind: Kind, on: boolean) {
  if (on) await api("marks", "PUT", { projectId, kind });
  else await api(`marks?projectId=${projectId}&kind=${kind}`, "DELETE");
  await reload();
}

const expanded = new Set<string>();
const FIRST = 12;

export async function projectView(view: HTMLElement) {
  const id = Number(query().get("id"));
  waiting(view, 3, 180);
  const at = here();
  const data = await api<ProjectData>(`projects/${id}`);
  if (at !== here()) return;
  const { project, people } = data;
  const nobody: Person = { level: null, coalition: null, campus: null };
  const card = (login: string, note?: string, kinds?: Kind[]) => personCard({ login, ...(people[login] ?? nobody) }, project, note, kinds);
  const section = (key: string, title: string, total: number, rows: { login: string; note?: string }[]) => {
    if (!rows.length) return null;
    const shown = expanded.has(`${id}:${key}`) ? rows : rows.slice(0, FIRST);
    return el(
      "section",
      {},
      el("h2", {}, title, el("span", { class: "count" }, total)),
      el("ul", { class: "peoplegrid" }, shown.map((r) => card(r.login, r.note))),
      shown.length < rows.length
        ? el(
            "button",
            {
              class: "showall",
              onclick: () => {
                expanded.add(`${id}:${key}`);
                void state.render();
              },
            },
            t("showAll", { n: rows.length }),
            icon("chevron-down"),
          )
        : total > rows.length
          ? el("p", { class: "muted" }, t("more", { n: rows.length, total }))
          : null,
    );
  };
  const marked = (kind: Kind) => data.marks.filter((m) => m.kind === kind);
  const mine = KINDS.flatMap((kind) => {
    const set = data.marks.find((m) => m.kind === kind && m.login === state.meta.me.login);
    const allowed = !!data.myStatus && MARK_STATUSES[kind].includes(data.myStatus as Status);
    if (!set && !allowed) return [];
    return [
      el(
        "div",
        { class: "mark" },
        el("button", { class: set ? "primary" : undefined, "aria-pressed": String(!!set), onclick: act(() => mark(project.id, kind, !set)) }, icon(set ? "check" : "plus"), t(kind)),
        set ? el("span", { class: "muted" }, t("until", { t: date(set.expiresAt) })) : null,
        set && allowed ? el("button", { class: "small", onclick: act(() => mark(project.id, kind, true)) }, t("renew")) : null,
      ),
    ];
  });
  const seekers = marked("teammate");
  const rest = [
    section("reviewer", t("reviewer"), marked("reviewer").length, marked("reviewer").map((m) => ({ login: m.login, note: t("until", { t: date(m.expiresAt) }) }))),
    section("can_review", t("can_review"), marked("can_review").length, marked("can_review").map((m) => ({ login: m.login, note: t("until", { t: date(m.expiresAt) }) }))),
    section("now", t("doing"), data.now.total, data.now.rows.map((r) => ({ login: r.login, note: t(r.status as Status) }))),
    section("finished", t("finished"), data.finished.total, data.finished.rows.map((r) => ({ login: r.login, note: r.percentage === null ? undefined : `${r.percentage}%` }))),
  ].filter((n) => n !== null);

  filled(
    view,
    link({ view: "projects" }, { class: "back" }, icon("arrow-left"), t("projects")),
    el(
      "header",
      { class: "projecthead rise" },
      el("h1", {}, project.title),
      el("p", { class: "facts-line mono muted" }, [project.xp ? t("xpReward", { n: number(project.xp) }) : null, project.hours ? t("hours", { n: project.hours }) : null].filter(Boolean).join(" · ")),
      project.description ? el("p", { class: "muted" }, project.description) : "",
    ),
    el(
      "div",
      { class: "partner rise" },
      el(
        "section",
        { class: "seekers" },
        el("h2", {}, t("findPartner"), el("span", { class: "count" }, seekers.length)),
        seekers.length
          ? el("ul", { class: "peoplegrid" }, seekers.map((m) => card(m.login, t("until", { t: date(m.expiresAt) }))))
          : empty(t("nobodyLooking"), mine.length ? t("beFirst") : t("askDoing")),
      ),
      el(
        "aside",
        { class: "card yours" },
        el("h2", {}, t("yourMarks"), data.myStatus ? statusBadge(data.myStatus as Status) : null),
        // Said before any mark can be set: setting one writes to others.
        mine.length && state.meta.alertsAvailable ? el("p", { class: "notice" }, t("marksNotify")) : "",
        mine.length ? el("div", { class: "marks" }, mine) : el("p", { class: "muted" }, t("notYours")),
        mine.length ? el("p", { class: "muted tiny" }, t("marksHelp")) : "",
      ),
    ),
    ...(rest.length ? rest : [empty(t("nobody"), t("askDoing"))]),
  );
}

export async function matchView(view: HTMLElement) {
  waiting(view, 3, 180);
  const at = here();
  const { projects } = await api<Matches>("matches");
  if (at !== here()) return;
  filled(
    view,
    el("header", { class: "lead rise" }, el("div", {}, el("h1", {}, t("matching")), el("p", { class: "muted" }, t("matchingHint")))),
    ...(projects.length
      ? projects.map((p) =>
          el(
            "section",
            {},
            el("h2", {}, link({ view: "project", id: String(p.id) }, {}, p.title), el("span", { class: "count" }, p.total), statusBadge(p.status as Status)),
            p.people.length
              ? el("ul", { class: "peoplegrid" }, p.people.map((person) => personCard(person, p, t(person.status as Status), person.marks)))
              : el("p", { class: "muted" }, t("nobodyElse")),
            p.total > p.people.length
              ? link({ view: "project", id: String(p.id) }, { class: "showall button" }, t("showAll", { n: p.total }), icon("arrow-right"))
              : null,
          ),
        )
      : [
          empty(
            t("noCurrent"),
            state.meta.me.synced ? t("noCurrentHint") : t("notSyncedHint"),
            link({ view: "projects" }, { class: "button primary" }, t("openProjects")),
          ),
        ]),
  );
}

export async function meView(view: HTMLElement) {
  const { marks, alerts, alertsAvailable } = state.meta;
  filled(
    view,
    el("header", { class: "lead rise" }, el("div", {}, el("h1", {}, t("mine")), el("p", { class: "muted" }, t("marksHelp")))),
    marks.length && alertsAvailable ? el("p", { class: "notice" }, t("marksNotify")) : "",
    marks.length
      ? el(
          "ul",
          { class: "grid" },
          marks.map((m) =>
            el(
              "li",
              { class: "card markcard reveal" },
              el("h3", {}, link({ view: "project", id: String(m.projectId) }, {}, m.title)),
              el("p", {}, el("span", { class: "badge" }, t(m.kind)), el("span", { class: "muted" }, t("until", { t: date(m.expiresAt) }))),
              el("i", { class: "life", style: `--w:${Math.min(1, Math.max(0.04, (m.expiresAt - Date.now()) / (14 * 86_400_000))).toFixed(3)}` }),
              el(
                "div",
                { class: "actions start" },
                el("button", { class: "small", onclick: act(() => mark(m.projectId, m.kind, true)) }, icon("refresh-cw", 14), t("renew")),
                el("button", { class: "small ghost", onclick: act(() => mark(m.projectId, m.kind, false)) }, icon("trash-2", 14), t("remove")),
              ),
            ),
          ),
        )
      : empty(t("noMarksTitle"), t("noMarks"), link({ view: "match" }, { class: "button primary" }, t("matching")), link({ view: "projects" }, { class: "button" }, t("openProjects"))),
    alertsAvailable
      ? el(
          "section",
          { class: "card alerts" },
          el(
            "label",
            { class: "switch" },
            el("input", {
              type: "checkbox",
              role: "switch",
              checked: alerts,
              onchange: (e: Event) => {
                api("alerts", "PUT", { enabled: (e.target as HTMLInputElement).checked })
                  .then(reload)
                  .catch(() => toast(t("failed")));
              },
            }),
            el("span", {}, el("b", {}, t("alerts")), el("span", { class: "muted" }, t("alertsHelp"))),
          ),
        )
      : "",
  );
}
