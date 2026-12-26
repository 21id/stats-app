/** Students as the pages show them: emblem, card, side panel and the message dialog. */
import { CONTACTS, type Contact, type Kind, type StudentRow, type StudentsPage } from "../src/shared.ts";
import campuses from "./campuses/campuses.json";
import { $, api, copy, date, link, number, state, t, toast } from "./core.ts";
import { el } from "./dom.ts";
import { icon } from "./icons.ts";

/** School 21 names campuses by their city in English; a city without a free emblem gets its initials. */
const CITIES = new Map(
  campuses.flatMap((c) => [c.city.en, c.school21_name?.replace(/^21\s+/, "")].filter(Boolean).map((name) => [name!.toLowerCase(), c] as const)),
);

export const cityName = (campus: string) => CITIES.get(campus.toLowerCase())?.city[state.lang] ?? campus;

export function emblem(campus: string, size = 20) {
  const file = CITIES.get(campus.toLowerCase())?.emblem;
  return file
    ? el("img", { class: "emblem", src: `/campuses/${file}`, alt: "", width: size, height: size })
    : el("span", { class: "emblem initials", "aria-hidden": "true", style: `width:${size}px;height:${size}px;font-size:${Math.round(size * 0.42)}px` }, campus.slice(0, 2).toUpperCase());
}

export const avatar = (login: string) => el("span", { class: "avatar", "aria-hidden": "true" }, login.slice(0, 2).toUpperCase());

export interface CardPerson {
  login: string;
  level: number | null;
  coalition: string | null;
  campus: string | null;
}

export function personCard(person: CardPerson, project: { id: number; title: string }, note?: string, kinds: Kind[] = []) {
  const me = person.login === state.meta.me.login;
  return el(
    "li",
    { class: `person tilt reveal${me ? " self" : ""}${kinds.length ? " marked" : ""}` },
    el(
      "button",
      { class: "who", onclick: () => preview(person.login) },
      avatar(person.login),
      el(
        "span",
        {},
        el("strong", { class: "mono" }, person.login),
        el("span", { class: "muted" }, [person.level === null ? null : `${t("level")} ${person.level}`, person.coalition].filter(Boolean).join(" · ")),
      ),
    ),
    el(
      "p",
      { class: "meta" },
      person.campus ? el("span", { class: "place" }, emblem(person.campus, 16), cityName(person.campus)) : null,
      note ? el("span", { class: "muted" }, note) : null,
    ),
    kinds.length ? el("p", { class: "chips" }, kinds.map((k) => el("span", { class: "badge" }, t(k)))) : null,
    me ? null : el("button", { class: "write", onclick: () => contactDialog(person.login, project.id, project.title) }, icon("message-circle"), t("contact")),
  );
}

export function statusBadge(status: StudentRow["current"][number]["status"]) {
  return el("span", { class: `status ${status}` }, t(status));
}

function panel(row: StudentRow) {
  const dialog = $<HTMLDialogElement>("panel");
  const me = row.login === state.meta.me.login;
  const facts = (["level", "xp", "xp3m", "prp", "crp", "coins"] as const).map((key) => el("div", {}, el("dt", {}, t(key)), el("dd", {}, number(row[key]))));
  dialog.replaceChildren(
    el(
      "div",
      { class: "panelhead" },
      avatar(row.login),
      el("div", {}, el("h2", { class: "mono" }, row.login), row.campus ? el("p", { class: "place" }, emblem(row.campus, 18), cityName(row.campus)) : null),
      el("button", { class: "iconbutton", "aria-label": t("close"), onclick: () => dialog.close() }, icon("x", 18)),
    ),
    el("p", { class: "muted" }, [row.coalition, row.wave, row.pool].filter(Boolean).join(" · ")),
    el("dl", { class: "facts" }, facts),
    el("h3", {}, t("current")),
    row.current.length
      ? el(
          "ul",
          { class: "current" },
          row.current.map((p) =>
            el(
              "li",
              {},
              el("div", {}, link({ view: "project", id: String(p.id) }, {}, p.title), statusBadge(p.status)),
              me ? null : el("button", { class: "small", onclick: () => contactDialog(row.login, p.id, p.title) }, icon("message-circle", 14), t("contact")),
            ),
          ),
        )
      : el("p", { class: "muted" }, t("noCurrent")),
    el(
      "div",
      { class: "actions" },
      el("button", { onclick: () => copy(row.login) }, icon("copy"), t("copyLogin")),
    ),
    row.syncedAt ? el("p", { class: "muted tiny" }, t("updated", { t: date(row.syncedAt) })) : "",
  );
  if (!dialog.open) dialog.showModal();
}

/** Opens the side panel; a card knows less than a table row, so the row is read by login. */
export async function preview(login: string, row?: StudentRow) {
  if (row) return panel(row);
  try {
    const page = await api<StudentsPage>(`students?q=${encodeURIComponent(login)}`);
    const found = page.rows.find((r) => r.login === login);
    if (found) panel(found);
    else toast(t("failed"));
  } catch {
    toast(t("failed"));
  }
}

export async function contactDialog(login: string, projectId: number, title: string) {
  const dialog = $<HTMLDialogElement>("dialog");
  const head = () => el("h2", {}, t("contactTitle", { login, project: title }));
  const close = el("button", { class: "ghost", onclick: () => dialog.close() }, t("close"));
  const copyLogin = el("button", { onclick: () => copy(login) }, t("copyLogin"));
  dialog.replaceChildren(head(), el("p", { class: "muted" }, t("loading")), close);
  dialog.showModal();
  const show = (...body: Node[]) => dialog.replaceChildren(head(), ...body, el("div", { class: "actions" }, copyLogin, close));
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
        CONTACTS.filter((c) => state.meta.contacts.includes(c)).map((kind) =>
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
                } catch (error) {
                  toast(t(String((error as { code?: string }).code).startsWith("limit_") ? "limit" : "failed"));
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
