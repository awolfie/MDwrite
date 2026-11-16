// Mermaid diagrams (```mermaid, as on GitHub). Mermaid is large, so it is loaded on first use.

type MermaidApi = typeof import('mermaid').default

let loading: Promise<MermaidApi> | null = null
let seq = 0

function load(): Promise<MermaidApi> {
  loading ??= import('mermaid').then(({ default: mermaid }) => {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: 'default',
      // Errors are shown by the caller; don't let Mermaid append its own error graphic.
      suppressErrorRendering: true
    })
    return mermaid
  })
  return loading
}

/** Renders diagram source to an SVG string. Throws with Mermaid's message on a syntax error. */
export async function renderMermaid(source: string): Promise<string> {
  const mermaid = await load()
  await mermaid.parse(source)
  const { svg } = await mermaid.render(`mdwrite-mermaid-${++seq}`, source)
  return svg
}

/** SVGs for each distinct diagram source that renders; failures are left out. */
export async function renderDiagrams(sources: Iterable<string>): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  for (const source of new Set(sources)) {
    try {
      out.set(source, await renderMermaid(source))
    } catch {
      // Exported as a plain code block instead.
    }
  }
  return out
}
