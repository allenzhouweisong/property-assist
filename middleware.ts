// =============================================================================
// Middleware: Refreshes the Supabase session on every request
// =============================================================================
// This runs before each page load and API call. It reads the auth cookies,
// refreshes the user's session if it's expired, and writes updated cookies
// back to the response. Without this, users would get logged out unexpectedly.
//
// File must live at the project root (same level as package.json).
// =============================================================================

import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

export async function middleware(request: NextRequest) {
  let response = NextResponse.next({
    request: { headers: request.headers },
  })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            response.cookies.set(name, value)
          )
        },
      },
    }
  )

  // Refreshes the session if expired. This keeps the user logged in.
  await supabase.auth.getUser()

  return response
}

export const config = {
  matcher: [
    // Run on most paths except static assets
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
