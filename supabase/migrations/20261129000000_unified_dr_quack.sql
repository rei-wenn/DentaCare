-- =====================================================================
-- DentaCare: Unified Dr. Quack assistant (role-based)
-- Append-only & idempotent.
--
-- Den (patients) and Dr. Quack (staff) are now one assistant, Dr. Quack,
-- served by one Edge Function (supabase/functions/dr-quack). The caller's
-- role decides the mode:
--   guest   -> patient mode, public tools
--   patient -> patient mode, own appointments and bills
--   admin   -> staff mode, clinic operations
--
-- This migration:
--   1. Renames den_conversations / den_messages to assistant_conversations /
--      assistant_messages and tags each conversation with the role it was
--      created under, so patient and staff contexts never mix.
--   2. Adds public.assistant_role(): the caller's role as RLS sees it.
--   3. Rewrites the conversation RLS: you only see conversations you own AND
--      that belong to the role you hold now (a demoted admin loses access to
--      staff conversations; a patient can never create one).
--   4. Tightens agent_runs inserts so an admin can only file runs as themself.
-- =====================================================================

BEGIN;

-- ---------- 1. Rename the conversation tables ----------
DO $$
BEGIN
  IF to_regclass('public.den_conversations') IS NOT NULL
     AND to_regclass('public.assistant_conversations') IS NULL THEN
    ALTER TABLE public.den_conversations RENAME TO assistant_conversations;
    ALTER INDEX IF EXISTS public.den_conversations_user_updated_idx
      RENAME TO assistant_conversations_user_updated_idx;
  END IF;
  IF to_regclass('public.den_messages') IS NOT NULL
     AND to_regclass('public.assistant_messages') IS NULL THEN
    ALTER TABLE public.den_messages RENAME TO assistant_messages;
    ALTER INDEX IF EXISTS public.den_messages_conversation_created_idx
      RENAME TO assistant_messages_conversation_created_idx;
  END IF;
END
$$;

ALTER TABLE public.assistant_conversations
  ADD COLUMN IF NOT EXISTS assistant_role text;

UPDATE public.assistant_conversations
SET assistant_role = CASE WHEN user_id IS NULL THEN 'guest' ELSE 'patient' END
WHERE assistant_role IS NULL;

ALTER TABLE public.assistant_conversations
  ALTER COLUMN assistant_role SET DEFAULT 'patient',
  ALTER COLUMN assistant_role SET NOT NULL;

ALTER TABLE public.assistant_conversations
  DROP CONSTRAINT IF EXISTS assistant_conversations_role_check;
ALTER TABLE public.assistant_conversations
  ADD CONSTRAINT assistant_conversations_role_check CHECK (
    assistant_role IN ('guest', 'patient', 'admin')
    -- Guest conversations have no account; account conversations are never 'guest'.
    AND ((assistant_role = 'guest') = (user_id IS NULL))
  );

CREATE INDEX IF NOT EXISTS assistant_conversations_user_role_idx
  ON public.assistant_conversations (user_id, assistant_role, updated_at DESC);

-- ---------- 2. The caller's assistant role, as RLS sees it ----------
CREATE OR REPLACE FUNCTION public.assistant_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT CASE
    WHEN auth.uid() IS NULL THEN 'guest'
    WHEN public.is_admin() THEN 'admin'
    ELSE 'patient'
  END;
$$;

REVOKE ALL ON FUNCTION public.assistant_role() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.assistant_role() TO anon, authenticated, service_role;

-- Keep updated_at current so conversation lists sort by last activity.
CREATE OR REPLACE FUNCTION public.touch_assistant_conversation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.assistant_conversations
  SET updated_at = now()
  WHERE id = NEW.conversation_id;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.touch_assistant_conversation() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS assistant_messages_touch_conversation ON public.assistant_messages;
CREATE TRIGGER assistant_messages_touch_conversation
  AFTER INSERT ON public.assistant_messages
  FOR EACH ROW EXECUTE FUNCTION public.touch_assistant_conversation();

-- ---------- 3. Privileges and RLS ----------
ALTER TABLE public.assistant_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assistant_conversations FORCE ROW LEVEL SECURITY;
ALTER TABLE public.assistant_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assistant_messages FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public.assistant_conversations FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.assistant_messages FROM PUBLIC, anon, authenticated;

-- The guest session-token hash is never readable by API clients.
GRANT SELECT (id, user_id, assistant_role, title, created_at, updated_at)
  ON public.assistant_conversations TO authenticated;
GRANT INSERT (user_id, assistant_role, title)
  ON public.assistant_conversations TO authenticated;
GRANT DELETE ON public.assistant_conversations TO authenticated;

-- Clients may only add their own 'user' messages; assistant replies and
-- rich cards are written by the Edge Function after its own ownership check.
GRANT SELECT, DELETE ON public.assistant_messages TO authenticated;
GRANT INSERT (conversation_id, role, content)
  ON public.assistant_messages TO authenticated;

GRANT ALL ON public.assistant_conversations, public.assistant_messages TO service_role;

DROP POLICY IF EXISTS den_conversations_select_own ON public.assistant_conversations;
DROP POLICY IF EXISTS den_conversations_insert_own ON public.assistant_conversations;
DROP POLICY IF EXISTS den_conversations_delete_own ON public.assistant_conversations;
DROP POLICY IF EXISTS den_messages_select_own ON public.assistant_messages;
DROP POLICY IF EXISTS den_messages_insert_own_user_role ON public.assistant_messages;
DROP POLICY IF EXISTS den_messages_delete_own ON public.assistant_messages;

DROP POLICY IF EXISTS assistant_conversations_select_own_role ON public.assistant_conversations;
CREATE POLICY assistant_conversations_select_own_role
  ON public.assistant_conversations
  FOR SELECT TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    AND assistant_role = (SELECT public.assistant_role())
  );

DROP POLICY IF EXISTS assistant_conversations_insert_own_role ON public.assistant_conversations;
CREATE POLICY assistant_conversations_insert_own_role
  ON public.assistant_conversations
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND assistant_role = (SELECT public.assistant_role())
  );

DROP POLICY IF EXISTS assistant_conversations_delete_own_role ON public.assistant_conversations;
CREATE POLICY assistant_conversations_delete_own_role
  ON public.assistant_conversations
  FOR DELETE TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    AND assistant_role = (SELECT public.assistant_role())
  );

DROP POLICY IF EXISTS assistant_messages_select_own_role ON public.assistant_messages;
CREATE POLICY assistant_messages_select_own_role
  ON public.assistant_messages
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.assistant_conversations AS c
      WHERE c.id = assistant_messages.conversation_id
        AND c.user_id = (SELECT auth.uid())
        AND c.assistant_role = (SELECT public.assistant_role())
    )
  );

DROP POLICY IF EXISTS assistant_messages_insert_own_role ON public.assistant_messages;
CREATE POLICY assistant_messages_insert_own_role
  ON public.assistant_messages
  FOR INSERT TO authenticated
  WITH CHECK (
    role = 'user'
    AND EXISTS (
      SELECT 1
      FROM public.assistant_conversations AS c
      WHERE c.id = assistant_messages.conversation_id
        AND c.user_id = (SELECT auth.uid())
        AND c.assistant_role = (SELECT public.assistant_role())
    )
  );

DROP POLICY IF EXISTS assistant_messages_delete_own_role ON public.assistant_messages;
CREATE POLICY assistant_messages_delete_own_role
  ON public.assistant_messages
  FOR DELETE TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.assistant_conversations AS c
      WHERE c.id = assistant_messages.conversation_id
        AND c.user_id = (SELECT auth.uid())
        AND c.assistant_role = (SELECT public.assistant_role())
    )
  );

-- ---------- 4. Staff-mode runs are filed under the caller only ----------
DROP POLICY IF EXISTS agent_runs_admin_insert ON public.agent_runs;
CREATE POLICY agent_runs_admin_insert
  ON public.agent_runs FOR INSERT TO authenticated
  WITH CHECK (public.is_admin() AND admin_id = (SELECT auth.uid()));

COMMIT;
