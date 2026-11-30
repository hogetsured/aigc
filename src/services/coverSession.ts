export type CoverView = 'cover' | 'workbench'

export const ENTERED_SESSION_KEY = 'liji-zhijing:entered-session:v1'
type SessionStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const session = () => window.sessionStorage

export function readCoverView(getStorage: () => SessionStorage = session): CoverView {
  try { return getStorage().getItem(ENTERED_SESSION_KEY) === '1' ? 'workbench' : 'cover' }
  catch { return 'cover' }
}

export function rememberCoverView(view: CoverView, getStorage: () => SessionStorage = session) {
  try {
    const storage = getStorage()
    if (view === 'workbench') storage.setItem(ENTERED_SESSION_KEY, '1')
    else storage.removeItem(ENTERED_SESSION_KEY)
  } catch { /* Navigation can still continue when an embedded browser blocks storage. */ }
}
