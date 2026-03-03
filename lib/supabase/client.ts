// =============================================================================
// Supabase client for the BROWSER (Client Components)
// =============================================================================
// Use this when you need to talk to Supabase from a React component that runs
// in the user's browser (e.g. the chat page, a login form).
// It uses cookies to keep the user logged in across page loads.
//
// Usage in a Client Component:
//   import { createClient } from '@/lib/supabase/client'
//   const supabase = createClient()
//   const { data } = await supabase.from('conversations').select('*')
// =============================================================================

import { createBrowserClient } from '@supabase/ssr'

// We keep a single browser client instance.
// This prevents multiple Supabase clients from fighting over the same auth lock
// (which can happen in React Strict Mode when effects run twice in development).
let browserClient:
  | ReturnType<typeof createBrowserClient>
  | null = null

/**
 * Creates a Supabase client for use in Client Components.
 * Call this inside your component (or in a hook); don't use it in API routes.
 */
export function createClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

  if (!url || !anonKey) {
    throw new Error(
      'Missing Supabase env vars. Add NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY to .env.local'
    )
  }

  if (!browserClient) {
    browserClient = createBrowserClient(url, anonKey)
  }

  return browserClient
}
