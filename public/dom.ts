type Child = Node | string | number | null | undefined | false;

/** Creates an element. Text is always set as text, so data of other students cannot inject markup. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> = {},
  ...children: (Child | Child[])[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (name.startsWith("on") || name === "value" || name === "checked" || name === "open") (node as any)[name] = value;
    else node.setAttribute(name, value === true ? "" : String(value));
  }
  node.append(...(children.flat().filter((c) => c !== null && c !== undefined && c !== false) as (Node | string)[]));
  return node;
}
