import { describe, expect, it } from 'vitest'
import { refreshAuthStoreIfNeeded, type OAuthStoreEntry } from '../server/auth-refresh.js'

describe('OAuth background and status-check auto-refresh', () => {
  it('refreshes expired Claude OAuth token when refresh token is present and preserves non-expired ChatGPT token', async () => {
    const now = 1_700_000_000_000
    const store: Record<string, OAuthStoreEntry> = {
      claude: {
        type: 'oauth',
        provider: 'anthropic',
        tokens: {
          access: 'old-claude-access',
          refresh: 'claude-refresh-1',
          expires: now - 5_000,
        },
      },
      chatgpt: {
        type: 'oauth',
        provider: 'openai',
        tokens: {
          access: 'valid-chatgpt-access',
          refresh: 'chatgpt-refresh-1',
          expires: now + 86_400_000,
        },
      },
    }

    const calls: string[] = []
    const mockFetch: typeof globalThis.fetch = async (url) => {
      calls.push(String(url))
      return new Response(
        JSON.stringify({
          access_token: 'new-claude-access',
          refresh_token: 'claude-refresh-2',
          expires_in: 28800,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }

    const written: Array<{ key: string; entry: OAuthStoreEntry }> = []
    const updated = await refreshAuthStoreIfNeeded({
      readStore: async () => structuredClone(store),
      writeEntry: async (key, entry) => {
        written.push({ key, entry })
      },
      now,
      fetchFn: mockFetch,
    })

    expect(calls).toEqual(['https://console.anthropic.com/v1/oauth/token'])
    expect(written).toHaveLength(1)
    expect(written[0]?.key).toBe('claude')
    expect(updated.claude.tokens?.access).toBe('new-claude-access')
    expect(updated.claude.tokens?.refresh).toBe('claude-refresh-2')
    expect((updated.claude.tokens?.expires ?? 0) > now).toBe(true)
    expect(updated.chatgpt.tokens?.access).toBe('valid-chatgpt-access')
  })

  it('deduplicates concurrent refresh calls and handles failed refresh gracefully', async () => {
    const now = 1_700_000_000_000
    const store: Record<string, OAuthStoreEntry> = {
      claude: {
        type: 'oauth',
        provider: 'anthropic',
        tokens: {
          access: 'expired-access',
          refresh: 'revoked-refresh',
          expires: now - 10_000,
        },
      },
    }

    let fetchCount = 0
    const mockFetch: typeof globalThis.fetch = async () => {
      fetchCount += 1
      await new Promise((r) => setTimeout(r, 20))
      return new Response('invalid_grant', { status: 400 })
    }

    const [a, b] = await Promise.all([
      refreshAuthStoreIfNeeded({
        readStore: async () => structuredClone(store),
        writeEntry: async () => {},
        now,
        fetchFn: mockFetch,
      }),
      refreshAuthStoreIfNeeded({
        readStore: async () => structuredClone(store),
        writeEntry: async () => {},
        now,
        fetchFn: mockFetch,
      }),
    ])

    expect(fetchCount).toBe(1)
    expect(a.claude.tokens?.access).toBe('expired-access')
    expect(b.claude.tokens?.access).toBe('expired-access')
  })
})
