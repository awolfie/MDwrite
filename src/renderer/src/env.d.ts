import type { MdwriteApi } from '../../shared/ipc'

declare global {
  interface Window {
    mdwrite: MdwriteApi
  }
}

export {}
