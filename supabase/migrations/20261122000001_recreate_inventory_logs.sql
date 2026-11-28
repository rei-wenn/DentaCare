BEGIN;

DROP TABLE IF EXISTS public.inventory_logs;

CREATE TABLE public.inventory_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id uuid NOT NULL REFERENCES public.inventory(id) ON DELETE RESTRICT,
  action public.inventory_action NOT NULL,
  change_amount integer NOT NULL,
  old_quantity integer NOT NULL CHECK (old_quantity >= 0),
  new_quantity integer NOT NULL CHECK (new_quantity >= 0),
  notes text,
  user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT inventory_logs_quantity_change_check
    CHECK (new_quantity = old_quantity + change_amount)
);

ALTER TABLE public.inventory_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.inventory_logs FROM PUBLIC, anon, authenticated;

COMMIT;