BEGIN;

CREATE TABLE public.den_conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  -- Nullable so the server can set it; never return it to authenticated clients.
  session_token_hash text,
  title text NOT NULL DEFAULT 'New conversation',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX den_conversations_user_updated_idx
  ON public.den_conversations (user_id, updated_at DESC);

CREATE TABLE public.den_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL
    REFERENCES public.den_conversations(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('user', 'assistant', 'tool')),
  content text NOT NULL,
  rich_cards jsonb NOT NULL DEFAULT '[]'::jsonb,
  token_count integer NOT NULL DEFAULT 0 CHECK (token_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX den_messages_conversation_created_idx
  ON public.den_messages (conversation_id, created_at);

CREATE TABLE public.ai_rate_limits (
  bucket_key text PRIMARY KEY,
  window_start timestamptz NOT NULL,
  request_count integer NOT NULL DEFAULT 0 CHECK (request_count >= 0)
);

ALTER TABLE public.den_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.den_conversations FORCE ROW LEVEL SECURITY;
ALTER TABLE public.den_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.den_messages FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ai_rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_rate_limits FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public.den_conversations FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.den_messages FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.ai_rate_limits FROM PUBLIC, anon, authenticated;

-- Users can read their conversations, but not the session-token hash.
GRANT SELECT (id, user_id, title, created_at, updated_at)
  ON public.den_conversations TO authenticated;
GRANT INSERT (user_id, title)
  ON public.den_conversations TO authenticated;
GRANT DELETE ON public.den_conversations TO authenticated;

-- Clients can submit user messages only. Assistant/tool messages and generated
-- metadata (rich_cards/token_count) should be written by trusted server code.
GRANT SELECT, DELETE ON public.den_messages TO authenticated;
GRANT INSERT (conversation_id, role, content)
  ON public.den_messages TO authenticated;

-- Rate-limit state is server-only; service_role bypasses RLS and has explicit privileges.
GRANT ALL ON public.ai_rate_limits TO service_role;
GRANT ALL ON public.den_conversations, public.den_messages TO service_role;

CREATE POLICY den_conversations_select_own
  ON public.den_conversations
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

CREATE POLICY den_conversations_insert_own
  ON public.den_conversations
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()));

CREATE POLICY den_conversations_delete_own
  ON public.den_conversations
  FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()));

CREATE POLICY den_messages_select_own
  ON public.den_messages
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.den_conversations AS c
      WHERE c.id = den_messages.conversation_id
        AND c.user_id = (SELECT auth.uid())
    )
  );

CREATE POLICY den_messages_insert_own_user_role
  ON public.den_messages
  FOR INSERT TO authenticated
  WITH CHECK (
    role = 'user'
    AND EXISTS (
      SELECT 1
      FROM public.den_conversations AS c
      WHERE c.id = den_messages.conversation_id
        AND c.user_id = (SELECT auth.uid())
    )
  );

CREATE POLICY den_messages_delete_own
  ON public.den_messages
  FOR DELETE TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.den_conversations AS c
      WHERE c.id = den_messages.conversation_id
        AND c.user_id = (SELECT auth.uid())
    )
  );

COMMIT;