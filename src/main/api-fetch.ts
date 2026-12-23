import { settings } from './settings'
import { fetchWithProxy, getProxySession } from './proxy'

/** One transport for chat streams, model lists and thinking-off retries. */
export const apiFetch: typeof fetch = async (input, init) => {
  const proxy = settings.networkProxy
  try {
    return await fetchWithProxy(proxy, input, init)
  } finally {
    if (settings.stealthEnabled) {
      void Promise.resolve()
        .then(() => getProxySession(proxy))
        .then((ses) => ses.clearHostResolverCache?.())
        .catch(() => {})
    }
  }
}
