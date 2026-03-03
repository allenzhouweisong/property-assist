// =============================================================================
// Supabase client for the SERVER (API routes, Server Components)
// =============================================================================
// Use this when you need to talk to Supabase from:
//   - An API route (e.g. app/api/chat/route.ts)
//   - A Server Component
//   - A Server Action
// It reads the user's session from cookies, so we know who is making the request.
//
// Usage in an API route:
//   import { createClient } from '@/lib/supabase/server'
//   const supabase = await createClient()
//   const { data: { user } } = await supabase.auth.getUser()
//   if (!user) return new Response('Unauthorized', { status: 401 })
// =============================================================================

import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'

/**
 * Creates a Supabase client for use on the server (API routes, Server Components).
 * Must be called with await because it reads cookies asynchronously.
 */
export async function createClient() {
  const cookieStore = await cookies()

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

  if (!url || !anonKey) {
    throw new Error(
      'Missing Supabase env vars. Add NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY to .env.local'
    )
  }

  return createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll()
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, options)
          )
        } catch {
          // Ignore when called from a Server Component (e.g. during render).
          // Middleware or the next request will refresh the session.
        }
      },
    },
  })
}
