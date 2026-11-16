import { net, protocol } from 'electron'
import { promises as fs } from 'node:fs'
import { extname, isAbsolute, normalize } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ASSET_PROTOCOL, assetUrlToPath } from '../shared/ipc'

const IMAGE_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.ico', '.avif'
])

/** Must be called before the app is ready. */
export function registerAssetScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: ASSET_PROTOCOL,
      privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true }
    }
  ])
}

const notFound = (): Response => new Response('Not found', { status: 404 })

/** Serves local image files to the renderer as md-asset://file/<encoded path>. */
export function registerAssetHandler(): void {
  protocol.handle(ASSET_PROTOCOL, async (request) => {
    let filePath: string
    try {
      filePath = normalize(assetUrlToPath(request.url))
    } catch {
      return notFound()
    }
    if (!isAbsolute(filePath) || !IMAGE_EXTS.has(extname(filePath).toLowerCase())) return notFound()
    try {
      if (!(await fs.stat(filePath)).isFile()) return notFound()
    } catch {
      return notFound()
    }
    const file = await net.fetch(pathToFileURL(filePath).toString())
    // The renderer fetches pictures to edit them on a canvas; without this header the
    // cross-origin (file:// -> md-asset:) read is blocked or taints the canvas.
    const headers = new Headers(file.headers)
    headers.set('Access-Control-Allow-Origin', '*')
    return new Response(file.body, { status: file.status, headers })
  })
}
