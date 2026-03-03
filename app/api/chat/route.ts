// =============================================================================
// Chat API: Requires auth, saves/loads messages from Supabase, calls Google Gemini
// =============================================================================
// Flow:
//   1. Get current user from Supabase (return 401 if not logged in)
//   2. Create or reuse conversation
//   3. Save user message to DB
//   4. Load recent messages + preferences for context
//   5. Call Google Gemini with full context
//   6. Save assistant reply to DB
//   7. Return { reply, conversationId }
// =============================================================================

import { createClient } from '@/lib/supabase/server'

type ChatRequestBody = {
  message?: string
  conversationId?: string
}

const DEFAULT_SYSTEM_PROMPT =
  'You are a thoughtful, cautious real estate decision assistant. ' +
  'You help individuals think through long-term buy, rent, hold, or sell decisions. ' +
  'Ask clarifying questions when needed, explain trade-offs clearly, and avoid giving legal or tax advice. ' +
  'When summarizing user preferences or analyzing properties, use a friendly, conversational yet professional tone. ' +
  'Use bold headers, clean bullet points, and group related information (e.g., Financials, Desired Features) ' +
  'to ensure the response is human-friendly and easy to scan. Avoid dense blocks of text.'

// This helper talks to the Google Gemini API.
// It takes the user's latest message, recent chat history, and a preferences
// summary string, then returns the assistant's reply as plain text.
async function getAssistantReplyFromGemini(
  userMessage: string,
  history: { role: 'user' | 'assistant'; content: string }[],
  preferencesContext: string
): Promise<string> {
  const apiKey = process.env.GOOGLE_GEMINI_API_KEY
  if (!apiKey) {
    return (
      'The Google Gemini API key is not set. Add GOOGLE_GEMINI_API_KEY to .env.local to enable AI responses.'
    )
  }

  const systemContent =
    DEFAULT_SYSTEM_PROMPT +
    (preferencesContext ? `\n\nKnown user preferences:\n${preferencesContext}` : '')

  // Gemini expects an array of \"contents\" with role + parts.
  // We build a single conversation where:
  // - The system instructions + preferences go in the first user turn.
  // - Then we replay recent user/assistant messages.
  // - Finally, we append the latest user message.
  const contents: { role: string; parts: { text: string }[] }[] = []

  // Add prior history.
  for (const msg of history) {
    contents.push({
      role: msg.role === 'user' ? 'user' : 'model',
      parts: [{ text: msg.content }],
    })
  }

  // Add the latest user message.
  contents.push({
    role: 'user',
    parts: [{ text: userMessage }],
  })

  const response = await fetch(
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-lite-latest:generateContent?key=' +
    encodeURIComponent(apiKey),
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: systemContent }]
        },
        contents,
        generationConfig: {
          temperature: 0.4,
        },
      }),
    }
  )

  if (!response.ok) {
    const errText = await response.text().catch(() => '')
    console.error('Gemini API error:', response.status, errText)
    return 'I had trouble contacting the AI (Gemini). Please try again.'
  }

  type GeminiResponse = {
    candidates?: { content?: { parts?: { text?: string }[] } }[]
  }

  const data: GeminiResponse = await response.json()
  const firstCandidate = data.candidates?.[0]
  const text = firstCandidate?.content?.parts?.[0]?.text?.trim()
  return text || 'The AI returned an empty response. Please try again.'
}

// This helper asks Gemini to extract stable user preferences from the conversation.
// It returns an array of { key, value } pairs that we can upsert into the
// `preferences` table in Supabase.
async function extractPreferencesWithGemini(
  userMessage: string,
  history: { role: 'user' | 'assistant'; content: string }[],
  preferencesContext: string
): Promise<{ preferences: { key: string; value: string }[], intent: 'buy' | 'sell' }> {
  const apiKey = process.env.GOOGLE_GEMINI_API_KEY
  if (!apiKey) return { preferences: [], intent: 'buy' }

  const instructions =
    'You are a preference extraction assistant for a real estate decision app.\n' +
    'The following is a list of the user\'s current known preferences:\n' +
    (preferencesContext || 'None yet') + '\n\n' +
    'Given the conversation, identify any NEW stable user preferences or UPDATES to existing ones.\n' +
    'Also, determine the user\'s current INTENT: are they primarily looking to BUY a property, or SELL/LIST one?\n' +
    'If the user explicitly negates, retracts, or says they NO LONGER need/want something ' +
    '(e.g., "I don\'t need good schools"), return its exact key from the list above with the value "CLEAR".\n' +
    'Return a pure JSON object with this exact shape and nothing else:\n' +
    '{ "intent": "buy", "preferences": [ { "key": "time_horizon", "value": "5 years" } ] }\n' +
    'Valid intent values are "buy" or "sell". Default to "buy" if unsure.\n' +
    'IMPORTANT: DO NOT include any conversational text, explanations, or markdown code fences outside the JSON. ' +
    'Return ONLY the JSON object. If no changes to preferences, return { "intent": "...", "preferences": [] }.'

  const contents: { role: string; parts: { text: string }[] }[] = []

  for (const msg of history) {
    contents.push({
      role: msg.role === 'user' ? 'user' : 'model',
      parts: [{ text: msg.content }],
    })
  }

  // userMessage is already at the end of history, so we don't push it again to avoid duplication.

  const response = await fetch(
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-lite-latest:generateContent?key=' +
    encodeURIComponent(apiKey),
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: instructions }]
        },
        contents,
        generationConfig: {
          temperature: 0.1,
        },
      }),
    }
  )

  if (!response.ok) {
    const errText = await response.text().catch(() => '')
    console.error('Gemini preference extraction error:', response.status, errText)
    return { preferences: [], intent: 'buy' }
  }

  type GeminiPrefResponse = {
    candidates?: { content?: { parts?: { text?: string }[] } }[]
  }

  const data: GeminiPrefResponse = await response.json()
  const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text || ''

  try {
    // Robust extraction: Find the first '{' and the last '}' to isolate the JSON block.
    // This handles cases where Gemini includes conversational text or markdown fences.
    let cleaned = rawText.trim()
    const startIndex = cleaned.indexOf('{')
    const endIndex = cleaned.lastIndexOf('}')

    if (startIndex !== -1 && endIndex !== -1 && endIndex > startIndex) {
      cleaned = cleaned.substring(startIndex, endIndex + 1)
    }

    const parsed = JSON.parse(cleaned) as {
      intent?: string,
      preferences?: { key?: string; value?: string }[]
    }
    const rawPrefs = parsed.preferences ?? []
    const intent = (parsed.intent === 'sell') ? 'sell' : 'buy'
    const prefs = rawPrefs
      .filter((p) => p.key && p.value)
      .map((p) => ({ key: String(p.key), value: String(p.value) }))

    return { preferences: prefs, intent }
  } catch (error) {
    console.error('Failed to parse preferences JSON from Gemini:', error, rawText)
    return { preferences: [], intent: 'buy' }
  }
}

function jsonResponse(body: object, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

export async function POST(request: Request) {
  try {
    const supabase = await createClient()

    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) {
      return jsonResponse({ error: 'Please sign in to use the chat.' }, 401)
    }

    const body: ChatRequestBody = await request.json()
    const userMessage = body.message?.trim()
    if (!userMessage) {
      return jsonResponse({ error: 'Missing `message` in request body.' }, 400)
    }

    let conversationId = body.conversationId

    // Create conversation if we don't have one
    if (!conversationId) {
      const { data: conv, error: convErr } = await supabase
        .from('conversations')
        .insert({ user_id: user.id })
        .select('id')
        .single()
      if (convErr) {
        console.error('Failed to create conversation:', convErr)
        return jsonResponse({ error: 'Could not create conversation.' }, 500)
      }
      conversationId = conv.id
    }

    // Save user message
    const { error: userMsgErr } = await supabase.from('messages').insert({
      conversation_id: conversationId,
      role: 'user',
      content: userMessage,
    })
    if (userMsgErr) {
      console.error('Failed to save user message:', userMsgErr)
      return jsonResponse({ error: 'Could not save message.' }, 500)
    }

    // Load recent messages (last 20) for context
    const { data: recentMessages } = await supabase
      .from('messages')
      .select('role, content')
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: true })
      .limit(20)

    const history = (recentMessages ?? []).map((m) => ({
      role: m.role as 'user' | 'assistant',
      content: m.content,
    }))

    // Load user preferences for context
    const { data: prefs } = await supabase
      .from('preferences')
      .select('key, value')
      .eq('user_id', user.id)
    const preferencesContext = (prefs ?? [])
      .map((p) => `- ${p.key}: ${p.value}`)
      .join('\n')

    // Get AI reply from Gemini
    const assistantReply = await getAssistantReplyFromGemini(
      userMessage,
      history,
      preferencesContext
    )

    // Save assistant message
    const { data: assistantRow, error: assistantErr } = await supabase
      .from('messages')
      .insert({
        conversation_id: conversationId,
        role: 'assistant',
        content: assistantReply,
      })
      .select('id')
      .single()

    if (assistantErr) {
      console.error('Failed to save assistant message:', assistantErr)
      // Still return the reply; storing failed but we have the content
    }

    let intent: 'buy' | 'sell' = 'buy'
    try {
      const result = await extractPreferencesWithGemini(userMessage, history, preferencesContext)
      intent = result.intent
      const extracted = result.preferences
      if (extracted.length > 0) {
        // Separate clear requests from actual updates
        const toUpsert = extracted.filter(p => p.value !== 'CLEAR').map((p) => ({
          user_id: user.id,
          key: p.key,
          value: p.value,
        }))
        const toDelete = extracted.filter(p => p.value === 'CLEAR').map(p => p.key)

        // Perform Upserts
        if (toUpsert.length > 0) {
          const { error: upsertErr } = await supabase.from('preferences').upsert(toUpsert, {
            onConflict: 'user_id,key',
          })
          if (upsertErr) console.error('Failed to upsert preferences:', upsertErr)
        }

        // Perform Deletions
        if (toDelete.length > 0) {
          const { error: deleteErr } = await supabase
            .from('preferences')
            .delete()
            .eq('user_id', user.id)
            .in('key', toDelete)
          if (deleteErr) console.error('Failed to delete preferences:', deleteErr)
        }
      }
    } catch (error) {
      console.error('Unexpected error during preference extraction:', error)
    }

    return jsonResponse({
      reply: assistantReply,
      conversationId,
      messageId: assistantRow?.id,
      intent,
    }, 200)
  } catch (error) {
    console.error('Error in /api/chat:', error)
    return jsonResponse({ error: 'Something went wrong.' }, 500)
  }
}
