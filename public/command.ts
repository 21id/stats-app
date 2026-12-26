/** Ctrl/Cmd K: students, projects, pages and actions in one list. */
import { noFilters, encodeFilters, type StudentsPage } from "../src/shared.ts";
import { $, api, open, state, t } from "./core.ts";
import { el } from "./dom.ts";
import { icon, type IconName } from "./icons.ts";
import { preview } from "./people.ts";

interface Item {
  icon: IconName;
  label: string;
  note: string;
  run: () => void;
}

const PER_GROUP = 6;

export function commandPalette(actions: () => Item[]) {
  const dialog = $<HTMLDialogElement>("command");
  if (dialog.open) return dialog.close();
  let items: Item[] = [];
  let found: Item[] = [];
  let active = 0;
  let typing: ReturnType<typeof setTimeout>;
  let asked = 0;
  const list = el("ul", { role: "listbox", id: "command-list", "aria-label": t("commandSearch") });
  const run = (item: Item | undefined) => {
    if (!item) return;
    dialog.close();
    item.run();
  };
  const select = (index: number) => {
    active = items.length ? (index + items.length) % items.length : 0;
    [...list.children].forEach((node, i) => node.setAttribute("aria-selected", String(i === active)));
    list.children[active]?.scrollIntoView({ block: "nearest" });
    input.setAttribute("aria-activedescendant", `command-${active}`);
  };
  const draw = (needle: string) => {
    const q = needle.trim().toLowerCase();
    const projects = state.meta.projects
      .filter((p) => q && p.title.toLowerCase().includes(q))
      .slice(0, PER_GROUP)
      .map((p): Item => ({ icon: "folder-kanban", label: p.title, note: t("projects"), run: () => open({ view: "project", id: String(p.id) }) }));
    items = [...found, ...projects, ...actions().filter((a) => a.label.toLowerCase().includes(q))];
    list.replaceChildren(
      ...items.map((item, i) =>
        el("li", { role: "option", id: `command-${i}`, onclick: () => run(item), onpointermove: () => active !== i && select(i) }, icon(item.icon), el("span", {}, item.label), el("small", { class: "muted" }, item.note)),
      ),
    );
    if (!items.length) list.append(el("li", { class: "muted", role: "presentation" }, t("nothingFound")));
    select(0);
  };
  const students = (needle: string) => {
    clearTimeout(typing);
    const id = ++asked;
    if (needle.trim().length < 2) return void (found = []);
    typing = setTimeout(async () => {
      const f = noFilters();
      f.q = needle.trim();
      const page = await api<StudentsPage>(`students?${encodeFilters(f)}`).catch(() => null);
      if (id !== asked || !page) return;
      found = page.rows.slice(0, PER_GROUP).map((row) => ({
        icon: "users",
        label: row.login,
        note: [row.campus, row.level === null ? null : `${t("level")} ${row.level}`].filter(Boolean).join(" · "),
        run: () => void preview(row.login, row),
      }));
      draw(input.value);
    }, 200);
  };
  const input = el("input", {
    type: "search",
    role: "combobox",
    "aria-controls": "command-list",
    "aria-expanded": "true",
    "aria-label": t("commandSearch"),
    placeholder: t("commandSearch"),
    autocomplete: "off",
    spellcheck: "false",
    oninput: () => {
      students(input.value);
      draw(input.value);
    },
    onkeydown: (e: KeyboardEvent) => {
      if (e.key === "ArrowDown") select(active + 1);
      else if (e.key === "ArrowUp") select(active - 1);
      else if (e.key === "Enter") run(items[active]);
      else return;
      e.preventDefault();
    },
  });
  dialog.replaceChildren(el("div", { class: "commandhead" }, icon("search", 18), input, el("kbd", {}, "Esc")), list);
  dialog.showModal();
  draw("");
  input.focus();
}
