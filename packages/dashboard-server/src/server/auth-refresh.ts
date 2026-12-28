export interface OAuthTokenRecord {
  access: string
  refresh: string
  expires: number
  accountId?: string
}

export interface OAuthStoreEntry {
  type: string
  provider?: string
  tokens?: Partial<OAuthTokenRecord>
  signedInAt?: number
  [key: string]: unknown
}

const ANTHROPIC_CLIENT_ID = '9d1c250a-e61b-44d9-88ed-5944d1962f5e'
const ANTHROPIC_TOKEN_URL = 'https://console.anthropic.com/v1/oauth/token'

const OPENAI_CODEX_CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann'
const OPENAI_CODEX_TOKEN_URL = 'https://auth.openai.com/oauth/token'

const REFRESH_LEEWAY_MS = 60_000
const REFRESH_TIMEOUT_MS = 10_000
const BACKGROUND_REFRESH_INTERVAL_MS = 15 * 60_000

const inFlightRefreshes = new Map<string, Promise<OAuthTokenRecord | null>>()

function isAnthropicProvider(provider: string | undefined): boolean {
  return provider === 'anthropic' || provider === 'anthropic-subscription'
}

function isOpenAiProvider(provider: string | undefined): boolean {
  return provider === 'openai' || provider === 'openai-subscription' || provider === 'chatgpt-subscription'
}

/** Refresh an OAuth access token using the provider's refresh endpoint. */
export async function refreshOAuthTokensForProvider(
  provider: string | undefined,
  refreshToken: string,
  fetchFn: typeof globalThis.fetch = globalThis.fetch,
): Promise<OAuthTokenRecord | null> {
  if (!refreshToken.trim()) return null

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REFRESH_TIMEOUT_MS)
  try {
    if (isAnthropicProvider(provider)) {
      const res = await fetchFn(ANTHROPIC_TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
          client_id: ANTHROPIC_CLIENT_ID,
        }),
        signal: controller.signal,
      })
      if (!res.ok) return null
      const json = (await res.json()) as {
        access_token?: unknown
        refresh_token?: unknown
        expires_in?: unknown
      }
      if (typeof json.access_token !== 'string' || typeof json.expires_in !== 'number') {
        return null
      }
      return {
        access: json.access_token,
        refresh: typeof json.refresh_token === 'string' && json.refresh_token ? json.refresh_token : refreshToken,
        expires: Date.now() + json.expires_in * 1_000,
      }
    }

    if (isOpenAiProvider(provider)) {
      const body = new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: OPENAI_CODEX_CLIENT_ID,
        refresh_token: refreshToken,
      })
      const res = await fetchFn(OPENAI_CODEX_TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        signal: controller.signal,
      })
      if (!res.ok) return null
      const json = (await res.json()) as {
        access_token?: unknown
        refresh_token?: unknown
        expires_in?: unknown
      }
      if (typeof json.access_token !== 'string' || typeof json.expires_in !== 'number') {
        return null
      }
      return {
        access: json.access_token,
        refresh: typeof json.refresh_token === 'string' && json.refresh_token ? json.refresh_token : refreshToken,
        expires: Date.now() + json.expires_in * 1_000,
      }
    }

    return null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Refresh any expired (or soon-to-expire) OAuth credentials in the auth store
 * that carry a refresh token, deduplicating concurrent refreshes per key.
 */
export async function refreshAuthStoreIfNeeded<T extends Record<string, OAuthStoreEntry | undefined>>(options: {
  readStore: () => Promise<T>
  writeEntry: (key: string, entry: OAuthStoreEntry) => Promise<void>
  now?: number
  fetchFn?: typeof globalThis.fetch
}): Promise<T> {
  const now = options.now ?? Date.now()
  const fetchFn = options.fetchFn ?? globalThis.fetch
  const store = await options.readStore()

  const entries = Object.entries(store)
  await Promise.all(
    entries.map(async ([key, entry]) => {
      if (!entry || entry.type !== 'oauth' || !entry.tokens) return
      const { refresh, expires } = entry.tokens
      if (typeof refresh !== 'string' || !refresh.trim()) return
      if (typeof expires !== 'number' || expires > now + REFRESH_LEEWAY_MS) return

      const inflightKey = `${key}:${entry.provider ?? ''}`
      let pending = inFlightRefreshes.get(inflightKey)
      if (!pending) {
        pending = refreshOAuthTokensForProvider(entry.provider, refresh, fetchFn).finally(() => {
          inFlightRefreshes.delete(inflightKey)
        })
        inFlightRefreshes.set(inflightKey, pending)
      }

      const refreshed = await pending
      if (!refreshed) return

      const updated: OAuthStoreEntry = {
        ...entry,
        tokens: {
          ...entry.tokens,
          ...refreshed,
        },
      }
      await options.writeEntry(key, updated)
      ;(store as Record<string, OAuthStoreEntry | undefined>)[key] = updated
    }),
  )

  return store
}

/** Start a non-blocking periodic background refresh for OAuth sessions. */
export function startBackgroundAuthRefresh<T extends Record<string, OAuthStoreEntry | undefined>>(options: {
  readStore: () => Promise<T>
  writeEntry: (key: string, entry: OAuthStoreEntry) => Promise<void>
}): ReturnType<typeof setInterval> {
  const timer = setInterval(() => {
    void refreshAuthStoreIfNeeded(options).catch(() => undefined)
  }, BACKGROUND_REFRESH_INTERVAL_MS)
  timer.unref()
  return timer
}
