BEGIN;

CREATE TABLE public.agent_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  goal text NOT NULL,
  plan jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'planning'
    CHECK (status IN ('planning', 'running', 'awaiting_approval', 'completed', 'failed', 'cancelled')),
  summary text,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

CREATE INDEX agent_runs_admin_created_idx
  ON public.agent_runs (admin_id, created_at DESC);

CREATE TABLE public.agent_steps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES public.agent_runs(id) ON DELETE CASCADE,
  step_index integer NOT NULL CHECK (step_index >= 0),
  tool_name text NOT NULL,
  tool_args jsonb NOT NULL DEFAULT '{}'::jsonb,
  risk_tier text NOT NULL CHECK (risk_tier IN ('read', 'write_low', 'write_high')),
  status text NOT NULL,
  preview_diff jsonb,
  result jsonb,
  approved_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  approved_at timestamptz,
  executed_at timestamptz,
  CONSTRAINT agent_steps_run_step_unique UNIQUE (run_id, step_index)
);

CREATE INDEX agent_steps_run_idx ON public.agent_steps (run_id);

CREATE TABLE public.admin_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  source text NOT NULL CHECK (source IN ('ui', 'dr_quack')),
  action text NOT NULL,
  target_table text NOT NULL,
  -- Text accommodates UUID and non-UUID target keys.
  target_id text,
  before_state jsonb,
  after_state jsonb,
  run_id uuid REFERENCES public.agent_runs(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX admin_audit_logs_actor_created_idx
  ON public.admin_audit_logs (actor_id, created_at DESC);
CREATE INDEX admin_audit_logs_run_idx
  ON public.admin_audit_logs (run_id);

ALTER TABLE public.agent_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_runs FORCE ROW LEVEL SECURITY;
ALTER TABLE public.agent_steps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_steps FORCE ROW LEVEL SECURITY;
ALTER TABLE public.admin_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_audit_logs FORCE ROW LEVEL SECURITY;

-- No API access for anon or service_role. This keeps access dependent on the
-- authenticated user's is_admin() result rather than service_role's RLS bypass.
REVOKE ALL ON public.agent_runs, public.agent_steps, public.admin_audit_logs
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.agent_runs, public.agent_steps, public.admin_audit_logs
  TO authenticated;

CREATE POLICY agent_runs_admin_select
  ON public.agent_runs FOR SELECT TO authenticated
  USING (public.is_admin());
CREATE POLICY agent_runs_admin_insert
  ON public.agent_runs FOR INSERT TO authenticated
  WITH CHECK (public.is_admin());

CREATE POLICY agent_steps_admin_select
  ON public.agent_steps FOR SELECT TO authenticated
  USING (public.is_admin());
CREATE POLICY agent_steps_admin_insert
  ON public.agent_steps FOR INSERT TO authenticated
  WITH CHECK (public.is_admin());

CREATE POLICY admin_audit_logs_admin_select
  ON public.admin_audit_logs FOR SELECT TO authenticated
  USING (public.is_admin());
CREATE POLICY admin_audit_logs_admin_insert
  ON public.admin_audit_logs FOR INSERT TO authenticated
  WITH CHECK (public.is_admin() AND actor_id = (SELECT auth.uid()));

COMMIT;