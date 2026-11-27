-- =====================================================================
-- DentaCare: staff audit-log entries written by the assistant are
-- tagged 'robi' (the assistant's name) instead of its old tag.
-- Existing rows are retagged so every entry uses the same value.
-- Idempotent.
-- =====================================================================
BEGIN;

ALTER TABLE public.admin_audit_logs DROP CONSTRAINT IF EXISTS admin_audit_logs_source_check;

-- The table forces row level security even for its owner; lift it just
-- for the retag, then put it back.
ALTER TABLE public.admin_audit_logs NO FORCE ROW LEVEL SECURITY;
UPDATE public.admin_audit_logs SET source = 'robi' WHERE source = 'dr_quack';
ALTER TABLE public.admin_audit_logs FORCE ROW LEVEL SECURITY;

ALTER TABLE public.admin_audit_logs
  ADD CONSTRAINT admin_audit_logs_source_check CHECK (source IN ('ui', 'robi'));

COMMIT;
