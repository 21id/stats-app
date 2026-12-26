/** Movement is transform and opacity only, and off when the system asks for less motion. */
export const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

const shown = new Map<string, number>();

/** Counts from the value last shown under `key`; the node already holds its final text width. */
export function countUp(node: HTMLElement, key: string, value: number, format: (n: number) => string) {
  const from = shown.get(key) ?? 0;
  shown.set(key, value);
  if (from === value || still()) return void (node.textContent = format(value));
  node.textContent = format(from);
  const start = performance.now();
  const step = (at: number) => {
    const p = Math.min(1, Math.max(0, (at - start) / 700));
    node.textContent = format(Math.round(from + (value - from) * (1 - (1 - p) ** 3)));
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

const observer = new IntersectionObserver(
  (entries) => {
    let i = 0;
    for (const entry of entries)
      if (entry.isIntersecting) {
        const node = entry.target as HTMLElement;
        node.style.setProperty("--i", String(Math.min(i++, 8)));
        node.classList.add("in");
        observer.unobserve(node);
      }
  },
  { rootMargin: "0px 0px -5% 0px" },
);

/** Cards fade up as they are scrolled to. */
export function reveal(root: ParentNode) {
  if (still()) return;
  for (const node of root.querySelectorAll(".reveal:not(.in)")) observer.observe(node);
}

/** Positions of keyed elements, to move them smoothly after the next render. */
export const positions = (root: ParentNode) =>
  new Map([...root.querySelectorAll<HTMLElement>("[data-flip]")].map((n) => [n.dataset.flip!, n.getBoundingClientRect().top]));

export function flip(root: ParentNode, before: Map<string, number>) {
  if (still() || !before.size) return;
  // All reads first, then the animations: one layout pass.
  const moves = [...root.querySelectorAll<HTMLElement>("[data-flip]")].map((n) => [n, before.get(n.dataset.flip!), n.getBoundingClientRect().top] as const);
  for (const [node, from, to] of moves) {
    if (to > innerHeight * 1.5) continue;
    if (from === undefined) node.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 250, easing: "ease-out" });
    else if (from !== to)
      node.animate([{ transform: `translateY(${Math.max(-400, Math.min(400, from - to))}px)` }, { transform: "none" }], {
        duration: 350,
        easing: "cubic-bezier(0.2, 0.7, 0.2, 1)",
      });
  }
}

/** Cards with `.tilt` lean towards the pointer. */
export function tilt() {
  if (!matchMedia("(pointer: fine)").matches) return;
  let current: HTMLElement | null = null;
  const reset = () => {
    current?.style.removeProperty("transform");
    current = null;
  };
  window.addEventListener(
    "pointermove",
    (event) => {
      const card = (event.target as Element).closest?.<HTMLElement>(".tilt") ?? null;
      if (card !== current) reset();
      if (!card || still()) return;
      current = card;
      const box = card.getBoundingClientRect();
      const x = (event.clientX - box.left) / box.width - 0.5;
      const y = (event.clientY - box.top) / box.height - 0.5;
      card.style.transform = `perspective(700px) rotateX(${(-y * 4).toFixed(2)}deg) rotateY(${(x * 4).toFixed(2)}deg) translateY(-2px)`;
    },
    { passive: true },
  );
}
