-- =============================================================================
-- Property Assist - Initial Database Schema
-- =============================================================================
-- This file defines the tables we need for:
--   1. Conversations (each chat session)
--   2. Messages (each message in a conversation)
--   3. Preferences (user preferences we learn over time)
--
-- Supabase Auth already creates a "users" table in auth.users.
-- We reference auth.users(id) as user_id in our tables.
--
-- HOW TO RUN THIS:
--   1. Go to your Supabase project dashboard (supabase.com)
--   2. Click "SQL Editor" in the left sidebar
--   3. Paste this entire file into the editor
--   4. Click "Run"
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Table: conversations
-- -----------------------------------------------------------------------------
-- Each row = one chat session. When a user starts a new chat, we create a new
-- conversation. All messages in that chat belong to this conversation.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Index: quickly find all conversations for a user (e.g. "show my chat history")
CREATE INDEX IF NOT EXISTS idx_conversations_user_id ON public.conversations(user_id);

-- Index: sort conversations by most recently updated
CREATE INDEX IF NOT EXISTS idx_conversations_updated_at ON public.conversations(updated_at DESC);

-- -----------------------------------------------------------------------------
-- Table: messages
-- -----------------------------------------------------------------------------
-- Each row = one message in a conversation. role is either 'user' or 'assistant'.
-- content is the message text.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Index: quickly load all messages for a conversation in order
CREATE INDEX IF NOT EXISTS idx_messages_conversation_id ON public.messages(conversation_id);
CREATE INDEX IF NOT EXISTS idx_messages_created_at ON public.messages(conversation_id, created_at);

-- -----------------------------------------------------------------------------
-- Table: preferences
-- -----------------------------------------------------------------------------
-- Each row = one preference we've learned about a user.
-- Examples: time_horizon = "5 years", target_location = "Austin, TX"
-- We use key/value so we can add new preference types without changing the schema.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.preferences (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(user_id, key)
);

-- Index: quickly find all preferences for a user
CREATE INDEX IF NOT EXISTS idx_preferences_user_id ON public.preferences(user_id);

-- -----------------------------------------------------------------------------
-- Row Level Security (RLS)
-- -----------------------------------------------------------------------------
-- RLS ensures users can ONLY read/write their own data.
-- Without RLS, any authenticated user could see another user's chats.
-- -----------------------------------------------------------------------------

ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.preferences ENABLE ROW LEVEL SECURITY;

-- Conversations: users can only access their own
CREATE POLICY "Users can manage own conversations"
  ON public.conversations
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Messages: users can only access messages in their own conversations
CREATE POLICY "Users can manage messages in own conversations"
  ON public.messages
  FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM public.conversations c
      WHERE c.id = messages.conversation_id AND c.user_id = auth.uid()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.conversations c
      WHERE c.id = messages.conversation_id AND c.user_id = auth.uid()
    )
  );

-- Preferences: users can only access their own
CREATE POLICY "Users can manage own preferences"
  ON public.preferences
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- -----------------------------------------------------------------------------
-- Trigger: auto-update updated_at on conversations
-- -----------------------------------------------------------------------------
-- When we add a new message, we want the conversation's updated_at to change
-- so we can sort by "most recent" correctly.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_conversation_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  UPDATE public.conversations
  SET updated_at = now()
  WHERE id = NEW.conversation_id;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trigger_messages_update_conversation
  AFTER INSERT ON public.messages
  FOR EACH ROW
  EXECUTE FUNCTION public.update_conversation_updated_at();
