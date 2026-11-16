import { createElement, type IconNode } from 'lucide'

type Child = Node | string | null | undefined | false
type Attrs = Record<string, string | number | boolean | null | undefined | EventListener>

/** Tiny hyperscript: h('button.rb.active', { title: 'Bold', onclick }, icon(Bold)) */
export function h<K extends keyof HTMLElementTagNameMap>(
  selector: K | `${K}.${string}` | `${K}#${string}`,
  attrs: Attrs = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const [tagAndId, ...classes] = selector.split('.')
  const [tag, id] = tagAndId.split('#')
  const el = document.createElement(tag) as HTMLElementTagNameMap[K]
  if (id) el.id = id
  if (classes.length) el.className = classes.join(' ')
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v)
    else if (v === true) el.setAttribute(k, '')
    else el.setAttribute(k, String(v))
  }
  for (const c of children) if (c) el.append(c)
  return el
}

export function icon(node: IconNode, size = 16): SVGElement {
  return createElement(node, { width: size, height: size, 'stroke-width': 1.75, class: 'icon' })
}

let toastTimer: number | undefined

/** Brief message at the bottom of the window. */
export function toast(message: string, ms = 2600): void {
  let el = document.querySelector<HTMLDivElement>('.toast')
  if (!el) {
    el = h('div.toast', { role: 'status', 'aria-live': 'polite' })
    document.body.append(el)
  }
  el.textContent = message
  el.classList.add('show')
  window.clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => el!.classList.remove('show'), ms)
}

export function debounce<A extends unknown[]>(fn: (...args: A) => void, ms: number) {
  let t: number | undefined
  const wrapped = (...args: A) => {
    window.clearTimeout(t)
    t = window.setTimeout(() => fn(...args), ms)
  }
  wrapped.cancel = () => window.clearTimeout(t)
  return wrapped
}
