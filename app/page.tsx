// =============================================================================
// Chat page with auth + persistent conversation
// =============================================================================
// - If not logged in: shows the login/signup form
// - If logged in: shows the chat UI
// - Tracks conversationId so messages are stored and loaded from Supabase
// =============================================================================

'use client'

import React, { useState, FormEvent, useEffect } from 'react'
import { createClient } from '../lib/supabase/client'
import AuthForm from '../components/AuthForm'
import type { User } from '@supabase/supabase-js'
import ReactMarkdown from 'react-markdown'

type ChatMessage = {
  id: number | string
  sender: 'user' | 'assistant'
  text: string
}

type PreferenceRow = {
  key: string
  value: string
}

// Friendly labels for preference keys.
// If a key isn't in this list, we'll fall back to a readable version of the key.
const PREFERENCE_LABELS: Record<string, string> = {
  time_horizon: 'Time horizon',
  budget: 'Budget',
  target_location: 'Target location',
  property_type: 'Property type',
  risk_tolerance: 'Risk tolerance',
  commute: 'Commute / access needs',
  schools: 'Schools priority',
  bedrooms: 'Bedrooms',
  bathrooms: 'Bathrooms',
  down_payment: 'Down payment',
  monthly_payment_target: 'Monthly payment target',
  investment_goal: 'Investment goal',
}

function humanizeKey(key: string) {
  const direct = PREFERENCE_LABELS[key]
  if (direct) return direct
  return key
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
}

export default function ChatPage() {
  const [user, setUser] = useState<User | null>(null)
  const [authLoading, setAuthLoading] = useState(true)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [conversationId, setConversationId] = useState<string | null>(null)
  const [preferences, setPreferences] = useState<PreferenceRow[]>([])
  const [preferencesLoading, setPreferencesLoading] = useState(false)
  const [input, setInput] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [sidebarMode, setSidebarMode] = useState<'buy' | 'sell'>('buy')

  // Load preferences from Supabase for the current user.
  async function loadPreferences() {
    if (!user) return
    setPreferencesLoading(true)

    const supabase = createClient()
    const { data, error } = await supabase
      .from('preferences')
      .select('key, value, updated_at')
      .order('updated_at', { ascending: false })

    if (!error && data) {
      setPreferences(
        data.map((row) => ({
          key: row.key,
          value: row.value,
        }))
      )
    }

    setPreferencesLoading(false)
  }

  // Check if user is logged in when the page loads
  useEffect(() => {
    const supabase = createClient()
    supabase.auth.getUser().then(({ data: { user } }) => {
      setUser(user)
      setAuthLoading(false)
    })

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null)
    })

    return () => subscription.unsubscribe()
  }, [])

  // After we know the user, load their most recent conversation + messages.
  useEffect(() => {
    if (!user) return
    const supabase = createClient()

    async function loadLatestConversation() {
      // Find the most recently updated conversation for this user.
      const { data: conversations, error: convError } = await supabase
        .from('conversations')
        .select('id')
        .order('updated_at', { ascending: false })
        .limit(1)

      if (convError || !conversations || conversations.length === 0) {
        // No previous conversations: keep showing empty state.
        return
      }

      const latest = conversations[0]
      setConversationId(latest.id)

      // Load the last 20 messages in that conversation, oldest first.
      const { data: rows, error: msgError } = await supabase
        .from('messages')
        .select('id, role, content')
        .eq('conversation_id', latest.id)
        .order('created_at', { ascending: true })
        .limit(20)

      if (msgError || !rows) {
        return
      }

      const loadedMessages: ChatMessage[] = rows.map((row) => ({
        id: row.id,
        sender: row.role === 'user' ? 'user' : 'assistant',
        text: row.content,
      }))

      setMessages(loadedMessages)
    }

    loadLatestConversation()
    loadPreferences()
  }, [user])

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!input.trim() || !user) return

    const newUserMessage: ChatMessage = {
      id: Date.now(),
      sender: 'user',
      text: input.trim(),
    }

    setMessages((prev) => [...prev, newUserMessage])
    setInput('')
    setIsLoading(true)

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: newUserMessage.text,
          conversationId: conversationId,
        }),
      })

      const data = await response.json()

      if (!response.ok) {
        if (response.status === 401) {
          setMessages((prev) => [
            ...prev,
            { id: Date.now() + 1, sender: 'assistant', text: 'Please sign in to continue.' },
          ])
          return
        }
        throw new Error(data.error || 'Failed to get a response.')
      }

      // Update sidebar mode if intent is returned
      if (data.intent) {
        setSidebarMode(data.intent)
      }

      // Store conversationId from first reply so later messages go to the same conversation
      if (data.conversationId) {
        setConversationId(data.conversationId)
      }

      const assistantMessage: ChatMessage = {
        id: data.messageId ?? Date.now() + 1,
        sender: 'assistant',
        text: data.reply,
      }
      setMessages((prev) => [...prev, assistantMessage])

      // The backend may have updated preferences after this message.
      // Refresh the preferences panel so the user can see the latest snapshot.
      await loadPreferences()
    } catch (error) {
      setMessages((prev) => [
        ...prev,
        {
          id: Date.now() + 2,
          sender: 'assistant',
          text: 'Sorry, I could not reach the server. Please try again.',
        },
      ])
    } finally {
      setIsLoading(false)
    }
  }

  async function handleSignOut() {
    const supabase = createClient()
    await supabase.auth.signOut()
    window.location.reload()
  }

  // Start a new conversation thread:
  // - Create a new conversation row in Supabase
  // - Clear the current chat messages from the screen
  // - Point future messages at the new conversationId
  async function handleNewConversation() {
    if (!user) return

    const supabase = createClient()
    const { data, error } = await supabase
      .from('conversations')
      .insert({ user_id: user.id })
      .select('id')
      .single()

    if (error || !data?.id) {
      setMessages((prev) => [
        ...prev,
        {
          id: Date.now(),
          sender: 'assistant',
          text: 'Sorry — I could not start a new conversation right now. Please try again.',
        },
      ])
      return
    }

    setConversationId(data.id)
    setMessages([])
  }

  // Still checking auth
  if (authLoading) {
    return (
      <main className="min-h-screen bg-slate-950 text-slate-50 flex items-center justify-center">
        <p className="text-slate-400">Loading…</p>
      </main>
    )
  }

  // Not logged in: show auth form
  if (!user) {
    return (
      <main className="min-h-screen bg-slate-950 text-slate-50 flex items-center justify-center px-4 py-6">
        <div className="flex flex-col items-center gap-6">
          <h1 className="text-xl font-semibold text-slate-100">Property Assist</h1>
          <p className="text-sm text-slate-400 text-center">
            Sign in or create an account to use the real estate decision assistant.
          </p>
          <AuthForm />
        </div>
      </main>
    )
  }

  // Logged in: show chat
  return (
    <main className="h-screen bg-slate-950 text-slate-50 flex items-center justify-center p-4">
      {/* Wrapper ensures columns stay side-by-side ALWAYS */}
      <div className="w-full max-w-6xl h-full max-h-[90vh] flex flex-row gap-6 opacity-0 animate-[fadeIn_0.5s_ease-out_forwards]">
        {/* Chat column */}
        <div className="flex-1 min-w-[300px] bg-slate-900 border border-slate-800 rounded-3xl shadow-2xl flex flex-col overflow-hidden h-full">
          <header className="px-5 py-4 border-b border-slate-800 bg-slate-900/90 backdrop-blur-md flex items-center justify-between z-10 shrink-0">
            <div>
              <h1 className="text-lg font-semibold text-slate-50 tracking-tight">Property Assist</h1>
              <p className="text-xs text-slate-400 mt-0.5">Your Real Estate AI</p>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleNewConversation}
                className="text-xs font-medium text-slate-300 bg-slate-800/50 hover:bg-slate-700 border border-slate-700/50 py-1.5 px-3 rounded-lg transition-all hover:shadow-md"
              >
                New Chat
              </button>
              <button
                type="button"
                onClick={handleSignOut}
                className="text-xs font-medium text-slate-400 hover:text-rose-400 py-1.5 px-2 rounded-lg transition-colors"
              >
                Sign out
              </button>
            </div>
          </header>

          <section className="flex-1 overflow-y-auto px-5 py-4 space-y-4 bg-gradient-to-b from-slate-900 to-slate-950/80 scroll-smooth">
            {messages.length === 0 ? (
              <div className="text-center text-sm text-slate-400 mt-12 flex flex-col items-center">
                <div className="w-16 h-16 bg-slate-800 rounded-2xl flex items-center justify-center mb-4 shadow-inner">
                  <span className="text-2xl">🏡</span>
                </div>
                <p className="font-semibold text-slate-200 text-base">
                  Welcome to your real estate assistant.
                </p>
                <p className="mt-2 text-slate-400 max-w-sm">
                  Tell me about your situation, time horizon, and what you&apos;re considering. Let&apos;s map out your next move.
                </p>
              </div>
            ) : (
              messages.map((message) => (
                <div
                  key={message.id}
                  className={`flex ${message.sender === 'user' ? 'justify-end' : 'justify-start'
                    } animate-[fadeInUp_0.3s_ease-out]`}
                >
                  <div
                    className={`max-w-[85%] px-4 py-3 text-sm leading-relaxed shadow-sm ${message.sender === 'user'
                      ? 'bg-sky-600/90 text-white rounded-2xl rounded-tr-sm border border-sky-500/50'
                      : 'bg-slate-800/80 text-slate-100 rounded-2xl rounded-tl-sm border border-slate-700/50'
                      }`}
                  >
                    {message.sender === 'user' ? (
                      <p>{message.text}</p>
                    ) : (
                      <ReactMarkdown
                        components={{
                          p: ({ children }) => <p className="mb-2 last:mb-0">{children}</p>,
                          h1: ({ children }) => <h1 className="text-lg font-bold mb-3 text-slate-50">{children}</h1>,
                          h2: ({ children }) => <h2 className="text-base font-bold mb-2 text-slate-50">{children}</h2>,
                          h3: ({ children }) => <h3 className="text-sm font-bold mb-2 text-slate-50">{children}</h3>,
                          h4: ({ children }) => <h4 className="text-xs font-bold mb-1 text-slate-100 uppercase tracking-wider">{children}</h4>,
                          ul: ({ children }) => <ul className="list-disc ml-4 mb-3 space-y-1">{children}</ul>,
                          ol: ({ children }) => <ol className="list-decimal ml-4 mb-3 space-y-1">{children}</ol>,
                          li: ({ children }) => <li className="pl-1">{children}</li>,
                          strong: ({ children }) => <strong className="font-semibold text-sky-400">{children}</strong>,
                          hr: () => <hr className="my-4 border-slate-700/50" />,
                        }}
                      >
                        {message.text}
                      </ReactMarkdown>
                    )}
                  </div>
                </div>
              ))
            )}

            {/* Loading Indicator */}
            {isLoading && (
              <div className="flex justify-start animate-[fadeIn_0.3s_ease-out]">
                <div className="max-w-[85%] px-4 py-3 text-sm rounded-2xl rounded-tl-sm bg-slate-800/50 border border-slate-700/30 text-slate-300 flex items-center gap-2">
                  <div className="w-2 h-2 rounded-full bg-slate-400 animate-bounce" style={{ animationDelay: '0ms' }} />
                  <div className="w-2 h-2 rounded-full bg-slate-400 animate-bounce" style={{ animationDelay: '150ms' }} />
                  <div className="w-2 h-2 rounded-full bg-slate-400 animate-bounce" style={{ animationDelay: '300ms' }} />
                </div>
              </div>
            )}
          </section>

          <form
            onSubmit={handleSubmit}
            className="border-t border-slate-800 bg-slate-900/95 backdrop-blur-lg px-4 py-4 flex items-center gap-3 shrink-0"
          >
            <input
              type="text"
              placeholder="Ask about your property journey..."
              value={input}
              onChange={(e) => setInput(e.target.value)}
              className="flex-1 bg-slate-950/50 text-slate-50 text-sm rounded-xl px-4 py-3.5 outline-none border border-slate-700/50 focus:border-sky-500/80 focus:ring-2 focus:ring-sky-500/20 placeholder:text-slate-500 transition-all shadow-inner"
            />
            <button
              type="submit"
              disabled={isLoading || !input.trim()}
              className="inline-flex items-center justify-center rounded-xl bg-sky-600 hover:bg-sky-500 disabled:bg-slate-800/80 disabled:text-slate-500 disabled:border-slate-700 text-sm font-semibold px-5 py-3.5 transition-all shadow-md active:scale-95 border border-sky-500/50 disabled:shadow-none"
            >
              {isLoading ? '...' : 'Send'}
            </button>
          </form>
        </div>

        {/* Preferences panel */}
        <aside className="w-[300px] bg-slate-900 border border-slate-800 rounded-3xl shadow-xl flex flex-col h-full overflow-hidden shrink-0">
          <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between bg-slate-900/90 backdrop-blur-md z-10">
            <div>
              <h2 className="text-sm font-semibold text-slate-100 tracking-tight">
                {sidebarMode === 'buy' ? 'Your Preferences' : 'Property Highlights'}
              </h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                {sidebarMode === 'buy' ? 'Automatically extracted' : 'Property Listing Profile'}
              </p>
            </div>
            {sidebarMode === 'buy' && (
              <button
                type="button"
                onClick={loadPreferences}
                className="text-xs font-medium text-slate-400 hover:text-sky-400 p-1.5 rounded-lg border border-transparent hover:border-slate-700 transition-colors bg-slate-800/30 hover:bg-slate-800"
                disabled={preferencesLoading}
                title="Refresh Preferences"
              >
                {preferencesLoading ? '⏳' : '🔄'}
              </button>
            )}
          </div>

          <div className="flex-1 overflow-y-auto px-5 py-4 scroll-smooth">
            {sidebarMode === 'buy' ? (
              <>
                {preferencesLoading && preferences.length === 0 ? (
                  <div className="flex items-center justify-center h-40">
                    <div className="w-6 h-6 border-2 border-slate-600 border-t-sky-500 rounded-full animate-spin"></div>
                  </div>
                ) : preferences.length === 0 ? (
                  <div className="text-sm text-slate-400 space-y-3 mt-4 text-center px-4">
                    <div className="w-12 h-12 bg-slate-800/50 rounded-full flex items-center justify-center mx-auto mb-2 text-xl">💡</div>
                    <p className="text-slate-300 font-medium">No preferences yet.</p>
                    <p className="text-xs text-slate-500 leading-relaxed">
                      As you chart your plans, I will pin important details here—like budget, location, and property type.
                    </p>
                  </div>
                ) : (
                  <ul className="space-y-3 pb-4">
                    {preferences.map((p, i) => (
                      <li
                        key={p.key}
                        className="bg-slate-950/60 border border-slate-800/60 hover:border-slate-700 hover:bg-slate-900 transition-all rounded-2xl p-4 shadow-sm animate-[fadeInUp_0.4s_ease-out]"
                        style={{ animationDelay: `${i * 50}ms`, animationFillMode: 'both' }}
                      >
                        <div className="flex items-center gap-2 mb-1.5">
                          <div className="w-1.5 h-1.5 rounded-full bg-sky-500/80"></div>
                          <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">{humanizeKey(p.key)}</p>
                        </div>
                        <p className="text-sm text-slate-200 leading-snug pl-3.5 border-l-2 border-slate-800 ml-[2px]">{p.value}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            ) : (
              <div className="space-y-6 pb-6 animate-[fadeIn_0.5s_ease-out]">
                {/* Selling Mode View (Highlights) */}
                <div className="bg-gradient-to-br from-indigo-600/20 to-sky-600/10 border border-indigo-500/30 rounded-2xl p-4 shadow-lg border-dashed">
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-[10px] font-bold uppercase tracking-[0.2em] text-indigo-400">Market Value</span>
                    <span className="text-xs font-bold text-slate-200">$545,000 - $580,000</span>
                  </div>
                  <div className="w-full bg-slate-800 h-1.5 rounded-full overflow-hidden">
                    <div className="bg-indigo-500 h-full w-[70%] animate-[slideRight_1.5s_ease-out]"></div>
                  </div>
                  <p className="text-[10px] text-slate-400 mt-2 text-center italic">Moderate-high competitiveness</p>
                </div>

                <div className="space-y-4">
                  <div>
                    <h3 className="text-[10px] font-bold uppercase tracking-widest text-slate-500 mb-3 ml-1">Key Selling Points</h3>
                    <div className="grid gap-2">
                      <div className="bg-slate-800/40 border border-slate-700/50 p-3 rounded-xl flex items-start gap-3">
                        <span className="text-base mt-0.5">✨</span>
                        <div>
                          <p className="text-xs font-semibold text-slate-200">Modern Layout</p>
                          <p className="text-[10px] text-slate-400 leading-relaxed">Open-concept kitchen and living area.</p>
                        </div>
                      </div>
                      <div className="bg-slate-800/40 border border-slate-700/50 p-3 rounded-xl flex items-start gap-3">
                        <span className="text-base mt-0.5">🌳</span>
                        <div>
                          <p className="text-xs font-semibold text-slate-200">Quiet Cul-de-sac</p>
                          <p className="text-[10px] text-slate-400 leading-relaxed">Safe and desirable neighborhood location.</p>
                        </div>
                      </div>
                      <div className="bg-slate-800/40 border border-slate-700/50 p-3 rounded-xl flex items-start gap-3">
                        <span className="text-base mt-0.5">💎</span>
                        <div>
                          <p className="text-xs font-semibold text-slate-200">Move-in Ready</p>
                          <p className="text-[10px] text-slate-400 leading-relaxed">Recent upgrades to HVAC and flooring.</p>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div>
                    <h3 className="text-[10px] font-bold uppercase tracking-widest text-slate-500 mb-3 ml-1">AI Recommendation</h3>
                    <div className="bg-sky-900/20 border border-sky-500/20 p-4 rounded-xl">
                      <p className="text-xs text-slate-300 leading-relaxed italic">
                        "Based on current market trends, listing in early Spring would maximize visibility. Consider professional staging for the primary suite."
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </aside>
      </div>

      <style dangerouslySetInnerHTML={{
        __html: `
        @keyframes fadeIn {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        @keyframes fadeInUp {
          from { opacity: 0; transform: translateY(10px); }
          to { opacity: 1; transform: translateY(0); }
        }
      `}} />
    </main>
  )
}
