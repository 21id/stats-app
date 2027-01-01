import { launch, open as openApp, theme as launchTheme } from "@21id/app/client";
import { commandPalette } from "./command.ts";
import { $, api, date, link, open, query, state, stored, store, t, viewName, type Meta } from "./core.ts";
import { el } from "./dom.ts";
import { LANG_NAMES, LANGS, pickLang, type Key, type Lang } from "./i18n.ts";
import { icon, type IconName } from "./icons.ts";
import { reveal, tilt } from "./motion.ts";
import { matchView, meView, projectsView, projectView } from "./pages.ts";
import { closeFilterSheet, studentsView } from "./students.ts";

const view = $("view");

const TABS: [value: string, label: Key, icon: IconName][] = [
  ["students", "students", "table-2"],
  ["projects", "projects", "folder-kanban"],
  ["match", "matching", "handshake"],
  ["me", "mine", "bookmark"],
];
const address = (value: string): Record<string, string> => (value === "students" ? {} : { view: value });

const logo = () => el("img", { src: "/brand/logo/21id-blue.svg", alt: "21ID", width: 49, height: 24 });
const dark = () => (document.documentElement.dataset.theme ?? "light") === "dark";

function setTheme(value: string) {
  document.documentElement.dataset.theme = value;
}
function toggleTheme() {
  setTheme(dark() ? "light" : "dark");
  store("theme", document.documentElement.dataset.theme);
  header();
}
function setLang(lang: Lang) {
  state.lang = lang;
  document.documentElement.lang = lang === "uz_new" ? "uz" : lang;
}

const command = () =>
  commandPalette(() => [
    ...TABS.map(([value, label, name]) => ({ icon: name, label: t(label), note: "", run: () => open(address(value)) })),
    { icon: dark() ? ("sun" as const) : ("moon" as const), label: t("theme"), note: "", run: toggleTheme },
  ]);

function header() {
  const { meta, lang } = state;
  const active = viewName() === "project" ? "projects" : viewName();
  $("top").replaceChildren(
    el(
      "div",
      { class: "bar" },
      link({}, { class: "home" }, logo(), el("span", {}, "Stats")),
      el(
        "nav",
        {},
        TABS.map(([value, label, name]) =>
          link(address(value), { "aria-current": active === value ? "page" : undefined }, icon(name, 18), el("span", {}, t(label)), value === "me" && meta.marks.length ? el("span", { class: "count" }, meta.marks.length) : null),
        ),
      ),
      el(
        "div",
        { class: "prefs" },
        el("button", { class: "searchbutton", "aria-label": t("commandSearch"), onclick: command }, icon("search"), el("span", {}, t("commandSearch")), el("kbd", {}, /Mac|iPhone|iPad/.test(navigator.userAgent) ? "⌘K" : "Ctrl K")),
        el(
          "select",
          {
            "aria-label": t("language"),
            onchange: (event: Event) => {
              setLang((event.target as HTMLSelectElement).value as Lang);
              store("lang", state.lang);
              // Kept pieces of the old page carry the old language.
              view.replaceChildren();
              delete view.dataset.filled;
              void state.render();
            },
          },
          LANGS.map((l) => el("option", { value: l, selected: l === lang }, LANG_NAMES[l])),
        ),
        el("button", { class: "iconbutton", "aria-label": t("theme"), title: t("theme"), onclick: toggleTheme }, icon(dark() ? "sun" : "moon", 18)),
      ),
    ),
  );
  $("fresh").replaceChildren(
    ...(meta.demo ? [el("span", { class: "badge" }, t("demo"))] : []),
    el("span", {}, meta.updatedAt ? t("updated", { t: date(meta.updatedAt) }) : t("notUpdated")),
    ...(meta.synced < meta.total ? [el("span", {}, t("coverage", { n: meta.synced, total: meta.total }))] : []),
    ...(meta.unchecked ? [el("span", {}, t("unchecked", { n: meta.unchecked }))] : []),
  );
}

let shownView = "";
let entering: ReturnType<typeof setTimeout>;

async function render() {
  if (!state.app.user) return;
  const name = viewName();
  const page = name + (name === "project" ? query().get("id") : "");
  if (page !== shownView) {
    shownView = page;
    closeFilterSheet();
    view.replaceChildren();
    delete view.dataset.filled;
    // Entrance movement plays on a new page only, not on every filter change.
    view.classList.remove("enter");
    void view.offsetWidth;
    view.classList.add("enter");
    clearTimeout(entering);
    entering = setTimeout(() => view.classList.remove("enter"), 1200);
  }
  header();
  view.dataset.view = name;
  const draw = ++state.draws;
  try {
    if (name === "projects") await projectsView(view);
    else if (name === "project") await projectView(view);
    else if (name === "match") await matchView(view);
    else if (name === "me") await meView(view);
    else await studentsView(view);
    reveal(view);
  } catch {
    // The student has moved on: the newer draw owns the page.
    if (draw !== state.draws) return;
    delete view.dataset.filled;
    view.replaceChildren(el("div", { class: "empty" }, el("p", {}, t("failed")), el("button", { class: "primary", onclick: () => state.render() }, t("retry"))));
  }
}
state.render = render;

const bar = () => el("div", { class: "bar" }, el("span", { class: "home" }, logo(), el("span", {}, "Stats")));

/** What a visitor sees: nothing is asked of the server until they sign in. */
function gate() {
  shownView = "";
  closeFilterSheet();
  document.querySelectorAll("dialog[open]").forEach((d) => (d as HTMLDialogElement).close());
  $("top").replaceChildren(bar());
  $("fresh").replaceChildren();
  delete view.dataset.filled;
  const problem = el("p", { role: "alert" });
  const enter = el(
    "button",
    {
      class: "primary",
      onclick: async () => {
        enter.disabled = true;
        problem.textContent = "";
        // A direct visit leaves the page here; the SDK brings back the address, filters included.
        await state.app.signIn().catch(() => (problem.textContent = t("failed")));
        enter.disabled = false;
      },
    },
    t("signIn"),
  );
  view.replaceChildren(el("div", { class: "empty gate" }, el("p", {}, t("intro")), enter, problem));
}

function failed(error: { code?: string }) {
  $("top").replaceChildren(bar());
  view.replaceChildren(
    el("div", { class: "empty gate" }, el("h1", {}, t(error?.code === "no_access" ? "noAccess" : "failed")), el("button", { class: "primary", onclick: () => location.reload() }, t("retry"))),
  );
}

async function enter() {
  state.meta = await api<Meta>("meta");
  await render();
}

async function start() {
  const launched = await launch();
  setTheme(stored<string | null>("theme", null) ?? launchTheme());
  setLang(pickLang(stored<string | null>("lang", null), launched?.lang, navigator.language));

  // A direct visit must ask for the permissions that contacting uses.
  state.app = await openApp({ scope: "openid directory:read messages:send", resume: true });
  // Signed in later, or the session ended.
  state.app.onUser((user) => (user ? void enter().catch(failed) : gate()));
  window.addEventListener("popstate", () => render());
  // Open filters close on a click elsewhere or Escape.
  const closeFilters = (keep?: Element | null) => view.querySelectorAll<HTMLDetailsElement>("details[open]").forEach((d) => d !== keep && (d.open = false));
  window.addEventListener("click", (e) => {
    const target = e.target as Element;
    // A re-render detaches the clicked node; only clicks still on the page count as outside.
    if (target.isConnected) closeFilters(target.closest("details"));
    // A click on the backdrop closes a dialog.
    if (target instanceof HTMLDialogElement) target.close();
  });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeFilters();
    if ((e.metaKey || e.ctrlKey) && e.code === "KeyK") {
      e.preventDefault();
      command();
    }
  });
  tilt();
  if (state.app.user) await enter();
  else gate();
}

start().catch(failed);
