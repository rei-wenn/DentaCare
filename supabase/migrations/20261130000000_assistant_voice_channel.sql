-- =====================================================================
-- Dr. Quack: hybrid voice + text
--
-- Tags each assistant message with the channel it travelled on:
--   'text'  typed by the user / shown as text
--   'voice' spoken by the user (browser speech-to-text) and read aloud
--           back to them (browser text-to-speech)
-- Audio never reaches the server; only the transcript and reply text are
-- stored, exactly as for typed messages. Existing RLS on assistant_messages
-- (owner + current role) is unchanged and covers the new column.
-- =====================================================================

BEGIN;

ALTER TABLE public.assistant_messages
  ADD COLUMN IF NOT EXISTS channel text NOT NULL DEFAULT 'text';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'assistant_messages_channel_check'
      AND conrelid = 'public.assistant_messages'::regclass
  ) THEN
    ALTER TABLE public.assistant_messages
      ADD CONSTRAINT assistant_messages_channel_check CHECK (channel IN ('text', 'voice'));
  END IF;
END
$$;

COMMENT ON COLUMN public.assistant_messages.channel IS
  'How the turn travelled: text (typed) or voice (spoken transcript, reply read aloud). Audio is never stored.';

COMMIT;
