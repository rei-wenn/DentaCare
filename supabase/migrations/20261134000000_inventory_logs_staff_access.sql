-- Stock tab: staff can read the movement log, and every movement name the dashboard
-- and admin_adjust_inventory use is a valid inventory_action.
--
-- Why:
-- * 20261122000001 rebuilt inventory_logs and revoked all access. The grant and admin
--   policy that give it back (20261127000000, section 3) did not reach every database,
--   so the Stock tab's "Log" button showed "Movement log unavailable".
-- * Some databases only have the restock / usage labels, so "Stock in" failed with
--   invalid input value for enum inventory_action: "stock_in". Both wordings stay valid.
--
-- Safe to run more than once. Can also be pasted into the Supabase SQL Editor as is.

-- 1. Every movement name in use.
alter type public.inventory_action add value if not exists 'restock';
alter type public.inventory_action add value if not exists 'usage';
alter type public.inventory_action add value if not exists 'stock_in';
alter type public.inventory_action add value if not exists 'stock_out';
alter type public.inventory_action add value if not exists 'waste';
alter type public.inventory_action add value if not exists 'expired';
alter type public.inventory_action add value if not exists 'adjustment';

-- 2. Admins may read and add log rows; patients and visitors may not.
grant select, insert on public.inventory_logs to authenticated;

drop policy if exists "inventory_logs: admin all" on public.inventory_logs;
create policy "inventory_logs: admin all"
  on public.inventory_logs
  for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());
