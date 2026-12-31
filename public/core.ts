/** State and helpers shared by the views. */
import type { Connection } from "@21id/app/client";
import { decodeFilters, encodeFilters, type Contact, type Filters, type Kind, type TextFilter } from "../src/shared.ts";
import { el } from "./dom.ts";
import { translate, type Key, type Lang } from "./i18n.ts";

export interface Meta {
  facets: Record<TextFilter, string[]>;
  projects: { id: number; title: string }[];
  updatedAt: number | null;
  synced: number;
  unchecked: number;
  total: number;
  demo: boolean;
  me: { login: string; campus: string | null; synced: boolean };
  marks: { projectId: number; title: string; kind: Kind; expiresAt: number }[];
  alerts: boolean;
  alertsAvailable: boolean;
  contacts: Contact[];
}

/** Set by `start` once the student is signed in; views run only after that. */
export const state = {
  app: undefined as unknown as Connection,
  meta: undefined as unknown as Meta,
  lang: "en" as Lang,
  /** Draws the current address again. */
  render: async () => {},
  /** Counts the draws: an answer that arrives for an older one is dropped. */
  draws: 0,
};

export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
export const t = (key: Key, values?: Record<string, string | number>) => translate(state.lang, key, values);
export const number = (value: number | null) => (value === null ? "–" : new Intl.NumberFormat("ru-RU").format(value));
export const date = (ms: number) =>
  new Date(ms).toLocaleString(state.lang === "en" ? "en-GB" : "ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
export const query = () => new URLSearchParams(location.search);
export const viewName = () => query().get("view") ?? "students";

export async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const response = await state.app.fetch(`/api/${path}`, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    const code = (data as { error?: string }).error;
    throw Object.assign(new Error(code ?? String(response.status)), { code });
  }
  return data as T;
}

let toastTimer: ReturnType<typeof setTimeout>;
export function toast(message: string) {
  const node = $("toast");
  node.textContent = message;
  // A manual popover sits above open dialogs; showing it again moves it to the top.
  if (node.matches(":popover-open")) node.hidePopover();
  node.showPopover();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.hidePopover(), 3500);
}

export const copy = async (text: string) => {
  // Clipboard can be refused inside a frame: then the text is shown to be selected.
  await navigator.clipboard.writeText(text).then(
    () => toast(t("copied")),
    () => prompt(t("copyLink"), text),
  );
};

export function go(params: URLSearchParams, replace = false) {
  history[replace ? "replaceState" : "pushState"](null, "", params.size ? `?${params}` : location.pathname);
  return state.render();
}

export function open(params: Record<string, string> | URLSearchParams) {
  void go(new URLSearchParams(params));
  scrollTo(0, 0);
}

export function link(params: Record<string, string>, props: Record<string, unknown>, ...children: (Node | string | null)[]) {
  const search = new URLSearchParams(params);
  return el(
    "a",
    {
      ...props,
      href: search.size ? `?${search}` : location.pathname,
      onclick: (event: MouseEvent) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        document.querySelectorAll("dialog[open]").forEach((d) => (d as HTMLDialogElement).close());
        open(search);
      },
    },
    ...children,
  );
}

export const change = (update: (f: Filters) => void, replace = false) => {
  const f = decodeFilters(query());
  f.page = 1;
  update(f);
  return go(encodeFilters(f), replace);
};

export function stored<T>(name: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(`stats:${name}`);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}
export function store(name: string, value: unknown) {
  try {
    localStorage.setItem(`stats:${name}`, JSON.stringify(value));
  } catch {}
}

/** Disables the button while `work` runs and says when it failed. */
export const act = (work: () => Promise<unknown>) => (event: Event) => {
  const button = event.currentTarget as HTMLButtonElement;
  button.disabled = true;
  work()
    .catch(() => toast(t("failed")))
    .finally(() => (button.disabled = false));
};

export async function reload() {
  state.meta = await api<Meta>("meta");
  await state.render();
}

/** An empty state that says what to do next. */
export const empty = (title: string, hint: string, ...actions: Node[]) =>
  el("div", { class: "empty" }, el("h2", {}, title), el("p", { class: "muted" }, hint), actions.length ? el("div", { class: "actions center" }, ...actions) : null);

export const skeleton = (count: number, height: number) =>
  el("div", { class: "skeletons", role: "status", "aria-label": t("loading") }, Array.from({ length: count }, () => el("div", { class: "skeleton", style: `height:${height}px` })));
