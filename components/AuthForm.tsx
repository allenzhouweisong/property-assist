// =============================================================================
// AuthForm: Simple email/password sign up and sign in
// =============================================================================
// Shows a minimal form for creating an account or logging in.
// Uses Supabase Auth. For MVP we keep it on the same page as the chat;
// if not logged in, this form is shown instead.
// =============================================================================

'use client'

import { useState, FormEvent } from 'react'
import { createClient } from '@/lib/supabase/client'

type Mode = 'signin' | 'signup'

export default function AuthForm() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [mode, setMode] = useState<Mode>('signin')
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const [isLoading, setIsLoading] = useState(false)

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!email.trim() || !password) return

    setIsLoading(true)
    setMessage(null)

    const supabase = createClient()

    try {
      if (mode === 'signup') {
        const { error } = await supabase.auth.signUp({ email, password })
        if (error) throw error
        setMessage({ type: 'success', text: 'Check your email to confirm your account.' })
        setMode('signin')
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email, password })
        if (error) throw error
        setMessage({ type: 'success', text: 'Signed in! Refreshing...' })
        window.location.reload()
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Something went wrong.'
      setMessage({ type: 'error', text: msg })
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <div className="w-full max-w-sm space-y-4">
      <h2 className="text-lg font-semibold text-slate-100">
        {mode === 'signin' ? 'Sign in' : 'Create account'}
      </h2>
      <form onSubmit={handleSubmit} className="space-y-3">
        <input
          type="email"
          placeholder="Email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="w-full bg-slate-800 text-slate-50 rounded-lg px-3 py-2 border border-slate-700 focus:border-sky-500 outline-none"
          required
        />
        <input
          type="password"
          placeholder="Password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="w-full bg-slate-800 text-slate-50 rounded-lg px-3 py-2 border border-slate-700 focus:border-sky-500 outline-none"
          required
          minLength={6}
        />
        {message && (
          <p
            className={`text-sm ${
              message.type === 'success' ? 'text-emerald-400' : 'text-red-400'
            }`}
          >
            {message.text}
          </p>
        )}
        <button
          type="submit"
          disabled={isLoading}
          className="w-full bg-sky-500 hover:bg-sky-400 disabled:bg-slate-600 text-white font-medium py-2 rounded-lg transition-colors"
        >
          {isLoading ? 'Please wait…' : mode === 'signin' ? 'Sign in' : 'Sign up'}
        </button>
      </form>
      <button
        type="button"
        onClick={() => setMode(mode === 'signin' ? 'signup' : 'signin')}
        className="text-sm text-slate-400 hover:text-slate-200"
      >
        {mode === 'signin'
          ? "Don't have an account? Sign up"
          : 'Already have an account? Sign in'}
      </button>
    </div>
  )
}
