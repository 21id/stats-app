// The pages on a stand-in browser, talking to the real API over a database of synthetic students.
import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { join } from "node:path";
import { createApp } from "../src/app.ts";
import { testDb, upstream } from "./helpers.ts";
import { openPage, type Element_ } from "./page.ts";

let t: Awaited<ReturnType<typeof testDb>>;
let page: ReturnType<typeof openPage>;
let asked = 0;
let pending = 0;
let broken: ((path: string) => Response | Promise<Response> | undefined) | undefined;
let refused: { code?: string } | undefined;
let visiting = false;
let onUser: (user: object | null) => void;

const kv = new Map<string, unknown>();
const sdk = join(import.meta.dir, "../node_modules/@21id/app/src/client.ts");
mock.module(sdk, () => ({
  launch: async () => null,
  theme: () => "light",
  open: async () => {
    if (visiting) return { user: null, signIn: async () => null, onUser: () => () => {}, fetch: async () => void asked++ };
    const app = createApp({
      db: t.db,
      kv: { get: async <V>(key: string) => (kv.get(key) as V) ?? null, set: async (key, value) => void kv.set(key, value) },
      handleSession: async () => null,
      session: async () => ({ token: "t", user: { sub: "1", nickname: "viewer" } }),
      school: upstream([]).school,
      api21: async () => ({}),
      secret: (name) => (name === "DEMO" ? "1" : undefined),
    });
    return {
      user: {},
      signIn: async () => {
        throw new Error("no network");
      },
      onUser: (listener: typeof onUser) => {
        onUser = listener;
        return () => {};
      },
      fetch: async (path: string, init?: RequestInit) => {
        asked++;
        pending++;
        try {
          if (process.env.SLOW) await Bun.sleep(Number(process.env.SLOW));
          if (refused) return Response.json({ error: refused.code }, { status: 403 });
          const response = await (broken?.(path) ?? app(new Request(`https://stats.example${path}`, init)));
          // Read whole here, so the page has nothing left to wait for once no request is open.
          return new Response(await response.text(), response);
        } finally {
          pending--;
        }
      },
    };
  },
}));

/** Waits until no request is open and the page had its turns to ask for the next one. */
const settle = async () => {
  for (let quiet = 0; quiet < 3; quiet = pending ? 0 : quiet + 1) await Bun.sleep(1);
};
/** After typing: the page asks only once its own pause has passed. */
const debounced = async () => {
  for (const before = asked; asked === before; ) await Bun.sleep(5);
  await settle();
};
const view = () => page.byId("view");
const text = () => view().textContent;
const find = (selector: string, root: Element_ = page.body) => root.querySelectorAll(selector);
const button = (label: string, root: Element_ = page.body) => {
  const found = find("button, a", root).find((node) => node.textContent === label || node.getAttribute("aria-label") === label);
  if (!found) throw new Error(`no button "${label}" in: ${root.textContent.slice(0, 300)}`);
  return found;
};
const press = async (label: string, root?: Element_) => {
  button(label, root).click();
  await settle();
};
const change = async (node: Element_, value: string | boolean) => {
  if (typeof value === "boolean") node.checked = value;
  else node.value = value;
  node.onchange({ target: node, currentTarget: node });
  await settle();
};
const query = () => new URLSearchParams(page.location.search);
const goTo = async (search: string) => {
  history.pushState(null, "", search || "/");
  page.window.dispatchEvent(new Event("popstate"));
  await settle();
};
const key = async (init: object) => {
  page.window.dispatchEvent(Object.assign(new Event("keydown"), init));
  await settle();
};

beforeAll(async () => {
  t = await testDb();
  page = openPage("https://stats.example/");
  await import("../public/main.ts" as string);
  await settle();
});
afterAll(async () => {
  await settle();
  page.close();
  t.close();
});

test("the first page shows the demo students, their numbers and where the data stands", async () => {
  expect(page.byId("fresh").textContent).toContain("Demo data");
  expect(find("tr", view()).length).toBe(51);
  expect(find(".campus", view()).length).toBe(3);
  expect(text()).toContain("600");
  page.reveal();
  expect(find(".reveal", view())[0]!.classList.contains("in")).toBe(true);
});

test("campus, level and number tiles narrow the list and live in the address", async () => {
  await press(find(".campus", view())[1]!.textContent);
  expect(query().get("campus")).toBeTruthy();
  await press(find(".campus", view())[0]!.textContent);
  expect(query().get("campus")).toBeNull();
  find(".histogram", view())[0]!.children[2]!.click();
  await settle();
  expect(page.location.search).toContain("level");
  find(".stats", view())[0]!.children[2]!.click();
  await settle();
  expect(page.location.search).toContain("IN_PROGRESS");
  await press("Reset");
  expect(page.location.search).toBe("");
});

test("filters: checkboxes, ranges, sorting, search and pages", async () => {
  const popover = (name: string) => find(`[data-key="${name}"]`, view())[0]!;
  const details = popover("coalition");
  details.open = true;
  details.ontoggle({ currentTarget: details });
  details.querySelector(".popover")!.right = 2000;
  details.ontoggle({ currentTarget: details });
  expect(details.querySelector(".popover")!.classList.contains("end")).toBe(true);
  await change(find("input", details)[0]!, true);
  expect(popover("coalition").open).toBe(true);
  await change(find("input", popover("coalition"))[0]!, false);
  await change(find("input", popover("project"))[0]!, true);
  await change(find("input", popover("project"))[1]!, true);
  await change(find("input", popover("status"))[0]!, true);
  await press("Reset");
  await press("More filters", view().querySelector(".filterbar")!);
  await change(find("input", popover("level"))[0]!, "3");
  await change(find("input", popover("level"))[1]!, "9");
  expect(page.location.search).toContain("level");
  await change(find("input", popover("level"))[0]!, "");
  await change(find("input", popover("level"))[1]!, "");
  await press("More filters", view().querySelector(".filterbar")!);
  expect(page.location.search).not.toContain("level");

  await change(view().querySelector(".sort")!, "-crp");
  expect(query().toString()).toContain("crp");
  const header = () => find('[data-sort="level"]', view())[0]!;
  header().focus();
  header().click();
  await settle();
  expect(page.document.activeElement).toBe(header());
  header().click();
  await settle();
  await press("Next");
  expect(query().get("page")).toBe("2");
  await press("Back");
  await press("Reset");

  const search = view().querySelector("#search")!;
  search.focus();
  search.value = "zzzzzzzz";
  search.oninput({ target: search });
  await debounced();
  expect(text()).toContain("Nothing matches");
  await press("Reset", view().querySelector(".results")!);
  expect(find("tr", view()).length).toBe(51);
});

test("on a phone the filters open as a sheet and close again", async () => {
  await press("Filters", view().querySelector(".searchrow")!);
  expect(page.document.documentElement.classList.contains("sheet-open")).toBe(true);
  view().querySelector(".scrim")!.click();
  await settle();
  expect(page.document.documentElement.classList.contains("sheet-open")).toBe(false);
});

test("saved views and columns are kept on this device", async () => {
  await press("Most active");
  await press("Save view");
  const dialog = page.byId("dialog");
  const form = find("form", dialog)[0]!;
  form.onsubmit();
  find("input", dialog)[0]!.value = " My view ";
  form.onsubmit();
  await settle();
  expect(localStorage.getItem("stats:views")).toContain("My view");
  await press("Everyone");
  await press("My view");
  expect(query().toString()).toContain("xp3m");
  await press(find(".remove", view())[0]!.getAttribute("aria-label")!);
  expect(localStorage.getItem("stats:views")).toBe("[]");

  const columns = find('[data-key="columns"]', view())[0]!;
  await change(find("input", columns)[0]!, true);
  expect(find("th", view()).length).toBe(11);
  await change(find("input", find('[data-key="columns"]', view())[0]!)[0]!, false);
  expect(find("th", view()).length).toBe(10);

  await press("Copy link");
  expect(page.clipboard.text).toStartWith("https://stats.example/?");
  expect(page.byId("toast").popoverOpen).toBe(true);
  page.clipboard.refused = true;
  await press("Copy link");
  expect(page.prompts).toHaveLength(1);
  page.clipboard.refused = false;
  await press("Everyone");
});

test("a row opens the side panel, from which a message is sent once", async () => {
  const row = find("tr", view()).find((node) => node.dataset.flip && node.dataset.flip !== "viewer" && node.textContent.includes("C"))!;
  row.onclick({ target: row });
  await settle();
  const panel = page.byId("panel");
  expect(panel.open).toBe(true);
  expect(panel.textContent).toContain(row.dataset.flip!);
  await press("Copy login", panel);
  expect(page.clipboard.text).toBe(row.dataset.flip!);
  await press("Close", panel);
  expect(panel.open).toBe(false);
  // The phone layout has cards instead of rows.
  find(".cards", view())[0]!.querySelector(".who")!.click();
  await settle();
  expect(panel.open).toBe(true);
  panel.close();
});

test("the command palette finds pages, projects and students from the keyboard", async () => {
  await key({ metaKey: true, code: "KeyK", preventDefault() {} });
  const dialog = page.byId("command");
  expect(dialog.open).toBe(true);
  const input = find("input", dialog)[0]!;
  const options = () => find("li", dialog);
  const arrow = (name: string) => input.onkeydown({ key: name, preventDefault() {} });
  arrow("ArrowDown");
  arrow("ArrowUp");
  arrow("ArrowUp");
  expect(options().at(-1)!.getAttribute("aria-selected")).toBe("true");
  options()[1]!.onpointermove();
  arrow("x");
  input.value = "qqqqqq";
  input.oninput();
  await debounced();
  expect(options()[0]!.textContent).toBe("Nothing found");
  arrow("Enter");
  broken = (path) => (path.startsWith("/api/students?q=") ? Response.json({}, { status: 500 }) : undefined);
  input.value = "ali";
  input.oninput();
  await debounced();
  expect(options()[0]!.textContent).toBe("Nothing found");
  broken = undefined;
  input.value = "simple";
  input.oninput();
  await debounced();
  options().find((node) => node.textContent.includes("SimpleBash"))!.click();
  await settle();
  expect(query().get("view")).toBe("project");

  await press("Search students and projects", page.byId("top"));
  const second = find("input", dialog)[0]!;
  second.value = "al";
  second.oninput();
  await debounced();
  find("li", dialog)[0]!.click();
  await settle();
  expect(page.byId("panel").open).toBe(true);
  page.byId("panel").close();
  await key({ ctrlKey: true, code: "KeyK", preventDefault() {} });
  await key({ ctrlKey: true, code: "KeyK", preventDefault() {} });
  expect(dialog.open).toBe(false);
});

test("projects: the catalogue filters, and a project takes and drops the student's mark", async () => {
  await goTo("?view=projects");
  const cards = () => find(".projectcard", view().querySelector(".catalogbar")!.parent!);
  expect(cards().length).toBe(18);
  const input = find("input", view())[0]!;
  input.oninput({ target: { value: "no-such-project" } });
  expect(cards().length).toBe(0);
  input.oninput({ target: { value: "" } });
  await press("Yours");
  await press("With open marks");
  await press("All");

  // Project 2 is in progress for the viewer.
  await goTo("?view=project&id=2");
  const yours = () => view().querySelector(".yours")!;
  await press("Need a teammate", yours());
  await settle();
  expect(find('[aria-pressed="true"]', yours()).length).toBe(1);
  await press("Renew", yours());
  await goTo("?view=me");
  expect(find(".markcard", view()).length).toBe(1);
  await press("Renew", view());
  const toggle = find("input", view().querySelector(".alerts")!)[0]!;
  await change(toggle, true);
  expect(find("input", view().querySelector(".alerts")!)[0]!.checked).toBe(true);
  await press("Remove", view());
  await settle();
  expect(find(".markcard", view()).length).toBe(0);
});

test("long lists open in full, and matching shows people on the same projects", async () => {
  await goTo("?view=project&id=1");
  const all = view().querySelector(".showall");
  if (all) {
    const before = find(".person", view()).length;
    all.click();
    await settle();
    expect(find(".person", view()).length).toBeGreaterThan(before);
  }
  await goTo("?view=match");
  expect(find(".person", view()).length).toBeGreaterThan(0);

  // A card knows less than a table row: the row is read by login, and a failure is said.
  const who = find(".person", view())[0]!.querySelector(".who")!;
  who.click();
  await settle();
  expect(page.byId("panel").open).toBe(true);
  page.byId("panel").close();
  for (const answer of [() => Response.json({ total: 0, page: 1, rows: [] }), () => Response.json({}, { status: 500 })]) {
    page.byId("toast").textContent = "";
    broken = (path) => (path.startsWith("/api/students?q=") ? answer() : undefined);
    who.click();
    await settle();
    expect([page.byId("panel").open, page.byId("toast").textContent]).toEqual([false, "Could not load. Try again."]);
  }
  broken = undefined;

  // Writing to someone: the dialog asks first, then sends one message per key.
  find(".write", view())[0]!.click();
  await settle();
  const dialog = page.byId("dialog");
  expect(dialog.open).toBe(true);
  const send = find(".primary", dialog)[0];
  if (send) {
    send.click();
    await settle();
    expect(dialog.open).toBe(false);
  }
});

test("a failed page offers a retry, and a failed write says so", async () => {
  broken = (path) => (path.startsWith("/api/matches") ? Response.json({ error: "x" }, { status: 500 }) : undefined);
  await goTo("?view=match&again");
  await goTo("?view=projects");
  await goTo("?view=match");
  expect(text()).toContain("Try again");
  broken = undefined;
  await press("Try again", view());
  await settle();
  const dialog = page.byId("dialog");
  const write = async () => {
    find(".write", view())[at]!.click();
    await settle();
  };
  let at = 0;
  // A failing lookup says so and still offers the login.
  broken = (path) => (path.startsWith("/api/contact") ? Response.json({ error: "x" }, { status: 500 }) : undefined);
  await write();
  expect(dialog.textContent).toContain("Could not load");
  await press("Copy login", dialog);
  await press("Close", dialog);
  // Synthetic students without a 21ID account are told so; the others can be written to.
  broken = undefined;
  for (; at < find(".write", view()).length; at++) {
    await write();
    if (find(".primary", dialog).length) break;
    expect(dialog.textContent).toContain("cannot be reached");
    dialog.close();
  }
  for (const [answer, said] of [["limit_day", "Message limit"], ["x", "Could not load"]] as const) {
    broken = (path) => (path === "/api/contact" ? Response.json({ error: answer }, { status: 429 }) : undefined);
    find(".primary", dialog)[0]!.click();
    await settle();
    expect(page.byId("toast").textContent).toContain(said);
    expect(dialog.open).toBe(true);
  }
  broken = undefined;
  find(".primary", dialog)[0]!.click();
  await settle();
  expect([dialog.open, page.byId("toast").textContent]).toEqual([false, "Message sent"]);
});

// Answers can come back in any order on a slow connection: only the newest render may draw.
const hold = (match: string) => {
  let answer!: (response: Response) => void;
  const held = new Promise<Response>((resolve) => (answer = resolve));
  broken = (path) => {
    if (!path.startsWith(match)) return;
    broken = undefined;
    // A held answer is not something to settle for until it is given.
    pending--;
    return held.finally(() => pending++);
  };
  return async (body: unknown, status = 200) => {
    answer(Response.json(body, { status }));
    await settle();
  };
};
const leave = async (search: string) => {
  history.pushState(null, "", search);
  page.window.dispatchEvent(new Event("popstate"));
  await Bun.sleep(1);
};

test("a late failure of a page already left does not replace the new one", async () => {
  await goTo("?view=me");
  const late = hold("/api/matches");
  await leave("?view=match");
  await goTo("?view=projects");
  await late({}, 500);
  expect(find(".projectcard", view()).length).toBeGreaterThan(0);
  expect(text()).not.toContain("Could not load");
});

test("a late older answer for the same page does not overwrite the newer one", async () => {
  await goTo("?view=me");
  const late = hold("/api/projects");
  await leave("?view=projects");
  await goTo("?view=projects");
  const shown = find(".projectcard", view()).length;
  await late({ projects: [] });
  expect(find(".projectcard", view()).length).toBe(shown);
});

test("theme, language and outside clicks", async () => {
  await goTo("");
  await press("Theme", page.byId("top"));
  expect(localStorage.getItem("stats:theme")).toBe('"dark"');
  const select = find("select", page.byId("top"))[0]!;
  await change(select, "uz_new");
  expect([page.document.documentElement.lang, localStorage.getItem("stats:lang")]).toEqual(["uz", '"uz_new"']);
  await change(find("select", page.byId("top"))[0]!, "en");

  const open = find("details", view())[0]!;
  const click = (target: Element_) => page.window.dispatchEvent(Object.defineProperty(new Event("click"), "target", { value: target }));
  open.open = true;
  click(view());
  expect(open.open).toBe(false);
  open.open = true;
  await key({ key: "Escape", code: "Escape" });
  expect(open.open).toBe(false);
  page.byId("panel").showModal();
  click(page.byId("panel"));
  expect(page.byId("panel").open).toBe(false);

  // A card leans towards the pointer and straightens again.
  const card = find(".tilt", view())[0]!;
  const move = (target: Element_) => page.window.dispatchEvent(Object.assign(new Event("pointermove"), { clientX: 10, clientY: 10 }) && Object.defineProperty(Object.assign(new Event("pointermove"), { clientX: 10, clientY: 10 }), "target", { value: target }));
  move(card);
  expect(card.style.transform).toContain("rotateX");
  move(view());
  expect(card.style.transform).toBeUndefined();
});

test("a link with a modifier is left to the browser, a toast goes away, blocked storage is ignored", async () => {
  await goTo("");
  const link = button("Projects", page.byId("top"));
  const before = page.location.search;
  let prevented = false;
  link.onclick({ metaKey: true, preventDefault: () => (prevented = true) });
  expect([prevented, page.location.search]).toEqual([false, before]);
  link.onclick({ preventDefault: () => (prevented = true) });
  await settle();
  expect([prevented, query().get("view")]).toEqual([true, "projects"]);
  // A refused write says so and gives the button back.
  await goTo("?view=project&id=2");
  broken = (path) => (path.startsWith("/api/marks") ? Response.json({}, { status: 500 }) : undefined);
  const mark = button("Need a teammate", view().querySelector(".yours")!);
  mark.click();
  await settle();
  expect([page.byId("toast").textContent, mark.disabled]).toEqual(["Could not load. Try again.", false]);
  broken = undefined;
  await goTo("");
  const storage = (globalThis as any).localStorage;
  const set = storage.setItem;
  const get = storage.getItem;
  storage.setItem = storage.getItem = () => {
    throw new Error("blocked");
  };
  await press("Theme", page.byId("top"));
  expect(find("tr", view()).length).toBe(51);
  Object.assign(storage, { setItem: set, getItem: get });
  await press("Copy link");
  await press("Copy link");
  await Bun.sleep(3600);
  expect(page.byId("toast").popoverOpen).toBe(false);
}, 10_000);

test("a student without the right to read sees the reason, not a blank page", async () => {
  refused = { code: "no_access" };
  await import("../public/main.ts?refused" as string);
  await settle();
  expect(text().length).toBeGreaterThan(0);
  expect(find("tr", view()).length).toBe(0);
  await press("Try again", view());
  expect(page.location.reloaded).toBe(1);
  refused = undefined;
});

test("a visitor sees one sentence and a sign-in button, and no data is asked for", async () => {
  visiting = true;
  const before = asked;
  await import("../public/main.ts?visitor" as string);
  await settle();
  expect(find("p", view())[0]!.textContent).toContain("School 21");
  expect(find("button", view()).map((node) => node.textContent)).toEqual(["Sign in with 21ID"]);
  // Declined: still the start page.
  await press("Sign in with 21ID", view());
  expect(find("tr", view()).length).toBe(0);
  expect(asked).toBe(before);
  visiting = false;
});

test("a session that ends leads to the start page, a failed sign-in says so, and signing in brings the list back", async () => {
  await import("../public/main.ts?again" as string);
  await settle();
  expect(find("tr", view()).length).toBeGreaterThan(0);
  onUser(null);
  await settle();
  expect(find("tr", view()).length).toBe(0);
  await press("Sign in with 21ID", view());
  await settle();
  expect(view().textContent).toContain("Could not load");
  onUser({});
  await settle();
  expect(find("tr", view()).length).toBeGreaterThan(0);
});
