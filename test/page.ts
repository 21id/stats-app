/**
 * Just enough of a browser for `public/*.ts`: a tree of elements, the selectors the pages use and
 * the globals they read. No HTML parsing: the pages build everything with `el()`.
 */

/** One compound selector: `tag`, `#id`, `.class`, `[attr]`, `[attr="v"]`, `:not(.class)`. */
function compound(node: Element_, selector: string): boolean {
  const parts = selector.match(/:not\([^)]*\)|\[[^\]]*\]|[#.]?[\w-]+/g)!;
  return parts.every((part) => {
    if (part.startsWith(":not(")) return !compound(node, part.slice(5, -1));
    if (part.startsWith("#")) return node.getAttribute("id") === part.slice(1);
    if (part.startsWith(".")) return node.classList.contains(part.slice(1));
    if (part.startsWith("[")) {
      const [, name, value] = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(part)!;
      if (name === "open") return node.open;
      return value === undefined ? node.getAttribute(name!) !== null : node.getAttribute(name!) === value;
    }
    return node.tag === part;
  });
}

export class Element_ extends EventTarget {
  nodes: (Element_ | string)[] = [];
  parent: Element_ | null = null;
  attributes = new Map<string, string>();
  dataset: Record<string, string> = {};
  style: any = { setProperty() {}, removeProperty: (name: string) => delete this.style[name] };
  value = "";
  checked = false;
  open = false;
  disabled = false;
  scrollLeft = 0;
  offsetWidth = 100;
  right = 100;
  popoverOpen = false;
  animations = 0;
  [other: string]: any;

  constructor(readonly tag: string, private page: { activeElement: Element_ | null; body: Element_ | null }) {
    super();
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name, String(value));
    if (name.startsWith("data-")) this.dataset[name.slice(5)] = String(value);
    if (name === "selected") this.selected = true;
    if (name === "disabled") this.disabled = true;
  }
  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }
  get classList() {
    const list = () => (this.getAttribute("class") ?? "").split(" ").filter(Boolean);
    const set = (next: string[]) => this.attributes.set("class", next.join(" "));
    return {
      contains: (name: string) => list().includes(name),
      add: (name: string) => set([...new Set([...list(), name])]),
      remove: (name: string) => set(list().filter((each) => each !== name)),
      toggle: (name: string, on: boolean) => (on ? this.classList.add(name) : this.classList.remove(name)),
    };
  }
  append(...nodes: (Element_ | string | number)[]) {
    for (const node of nodes) {
      if (node instanceof Element_) {
        node.parent = this;
        this.nodes.push(node);
      } else this.nodes.push(String(node));
    }
  }
  replaceChildren(...nodes: (Element_ | string)[]) {
    for (const node of this.nodes) if (node instanceof Element_) node.parent = null;
    this.nodes = [];
    this.append(...nodes);
  }
  remove() {
    if (this.parent) this.parent.nodes = this.parent.nodes.filter((node) => node !== this);
    this.parent = null;
  }
  get children(): Element_[] {
    return this.nodes.filter((node): node is Element_ => node instanceof Element_);
  }
  get all(): Element_[] {
    return this.children.flatMap((child) => [child, ...child.all]);
  }
  get isConnected(): boolean {
    return this === this.page.body || !!this.parent?.isConnected;
  }
  get textContent(): string {
    return this.nodes.map((node) => (typeof node === "string" ? node : node.textContent)).join("");
  }
  set textContent(text: string) {
    this.replaceChildren(String(text));
  }
  matches(selector: string): boolean {
    if (selector === ":popover-open") return this.popoverOpen;
    return selector.split(",").some((each) => compound(this, each.trim()));
  }
  querySelectorAll(selector: string) {
    return this.all.filter((node) => node.matches(selector));
  }
  querySelector(selector: string) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  closest(selector: string): Element_ | null {
    return this.matches(selector) ? this : (this.parent?.closest(selector) ?? null);
  }
  focus() {
    this.page.activeElement = this;
  }
  click() {
    this.onclick?.({ currentTarget: this, target: this, button: 0, preventDefault() {} });
  }
  showModal() {
    this.open = true;
  }
  close() {
    this.open = false;
  }
  showPopover() {
    this.popoverOpen = true;
  }
  hidePopover() {
    this.popoverOpen = false;
  }
  scrollIntoView() {}
  getBoundingClientRect() {
    const top = this.parent ? this.parent.children.indexOf(this) * 10 : 0;
    return { top, left: 0, width: 200, height: 100, right: this.right };
  }
  animate() {
    this.animations++;
  }
}

export function openPage(url: string) {
  const g = globalThis as any;
  const state = { activeElement: null as Element_ | null, body: null as Element_ | null };
  const make = (tag: string) => new Element_(tag, state);
  const body = (state.body = make("body"));
  const ids: [string, string][] = [["header", "top"], ["p", "fresh"], ["main", "view"], ["dialog", "panel"], ["dialog", "command"], ["dialog", "dialog"], ["p", "toast"]];
  for (const [tag, id] of ids) {
    const node = make(tag);
    node.setAttribute("id", id);
    body.append(node);
  }
  const root = make("html");
  const document = {
    documentElement: Object.assign(root, { lang: "" }),
    get activeElement() {
      return state.activeElement;
    },
    createElement: make,
    createElementNS: (_: string, tag: string) => make(tag),
    getElementById: (id: string) => body.all.find((node) => node.getAttribute("id") === id) ?? null,
    querySelectorAll: (selector: string) => body.querySelectorAll(selector),
  };
  const location: any = { reloaded: 0, reload: () => location.reloaded++ };
  const go = (to: string) => {
    const next = new URL(to, location.href ?? url);
    Object.assign(location, { href: next.href, origin: next.origin, pathname: next.pathname, search: next.search });
  };
  go(url);
  const storage = () => {
    const values = new Map<string, string>();
    return { values, getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value) };
  };
  const window: any = new EventTarget();
  window.parent = window;
  const media = { reduce: false, fine: true };
  const seen: Element_[] = [];
  let intersect: (entries: object[]) => void = () => {};
  const clipboard = { text: "", refused: false, writeText: async (text: string) => (clipboard.refused ? Promise.reject(new Error("refused")) : void (clipboard.text = text)) };
  const prompts: string[] = [];
  const globals: Record<string, unknown> = {
    window,
    document,
    location,
    history: { pushState: (_: unknown, __: string, to: string) => go(to), replaceState: (_: unknown, __: string, to: string) => go(to) },
    localStorage: storage(),
    sessionStorage: storage(),
    navigator: { language: "en-GB", userAgent: "Macintosh", clipboard },
    matchMedia: (query: string) => ({ matches: query.includes("reduce") ? media.reduce : query.includes("fine") ? media.fine : false }),
    IntersectionObserver: class {
      constructor(callback: (entries: object[]) => void) {
        intersect = callback;
      }
      observe(node: Element_) {
        seen.push(node);
      }
      unobserve() {}
    },
    requestAnimationFrame: (step: (at: number) => void) => setTimeout(() => step(performance.now() + 1000), 1),
    innerWidth: 1280,
    innerHeight: 800,
    scrollTo: () => {},
    getSelection: () => "",
    prompt: (_: string, text: string) => prompts.push(text),
    HTMLDialogElement: class {
      static [Symbol.hasInstance](node: unknown) {
        return node instanceof Element_ && node.tag === "dialog";
      }
    },
  };
  const kept = Object.keys(globals).map((name) => [name, Object.getOwnPropertyDescriptor(g, name)] as const);
  for (const [name, value] of Object.entries(globals)) Object.defineProperty(g, name, { value, configurable: true, writable: true });
  return {
    window,
    location,
    document,
    body,
    media,
    clipboard,
    prompts,
    seen,
    /** Scrolls everything observed into sight. */
    reveal: () => intersect(seen.map((target) => ({ target, isIntersecting: true }))),
    byId: (id: string) => document.getElementById(id)!,
    close() {
      for (const [name, descriptor] of kept) {
        if (descriptor) Object.defineProperty(g, name, descriptor);
        else delete g[name];
      }
    },
  };
}
