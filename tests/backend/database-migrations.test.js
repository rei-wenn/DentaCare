import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const MIGRATIONS_DIR = path.resolve('supabase/migrations');

function readAllMigrations() {
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  const combined = files.map((f) => fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8')).join('\n');
  return { files, combined };
}

test('Database migrations: all Plan 04 & alignment migrations exist in supabase/migrations/', () => {
  const { files } = readAllMigrations();
  const expected = [
    '20261122000000_hardening.sql',
    '20261122000001_recreate_inventory_logs.sql',
    '20261123000000_operational_rpcs.sql',
    '20261124000000_notifications.sql',
    '20261125000000_den_ai.sql',
    '20261126000000_dr_quack.sql',
    '20261127000000_cross_plan_alignment.sql',
    '20261128000000_dashboard_rpc_fixes.sql',
    '20261129000000_unified_dr_quack.sql',
  ];
  for (const name of expected) {
    assert.ok(files.includes(name), `Missing migration ${name}`);
  }
});

test('Database Phase 0 fix: is_dentist_available drops 3-arg overload and defines single 4-arg function with DEFAULT NULL', () => {
  const alignSql = fs.readFileSync(
    path.join(MIGRATIONS_DIR, '20261127000000_cross_plan_alignment.sql'),
    'utf8'
  );
  assert.match(
    alignSql,
    /DROP FUNCTION IF EXISTS public\.is_dentist_available\(uuid,\s*timestamptz,\s*timestamptz\);/i
  );
  assert.match(
    alignSql,
    /CREATE FUNCTION public\.is_dentist_available\([\s\S]*p_exclude_appointment_id uuid DEFAULT NULL/i
  );
  assert.match(alignSql, /confirm_appointment[\s\S]*public\.is_admin\(\)/i);
  assert.match(alignSql, /raw_user_meta_data->>'picture'/i);
});

test('Database schema contracts: all 8 operational RPCs, notifications, assistant & RLS policies exist', () => {
  const { combined } = readAllMigrations();
  const requiredSymbols = [
    'complete_patient_profile',
    'patient_reschedule_appointment',
    'admin_reschedule_appointment',
    'admin_create_walk_in',
    'admin_create_bill',
    'admin_record_payment',
    'admin_adjust_inventory',
    'admin_bulk_confirm_appointments',
    'appointment_events',
    'email_outbox',
    'den_conversations',
    'den_messages',
    'ai_rate_limits',
    'agent_runs',
    'agent_steps',
    'admin_audit_logs',
    'agent_runs_admin_update',
    'agent_steps_admin_update',
    'inventory_logs: admin all',
    'email_outbox: admin select',
    'email_outbox: admin update',
    'email_outbox: patient read own',
    'quantity_changed',
  ];
  for (const sym of requiredSymbols) {
    assert.ok(combined.includes(sym), `Missing SQL contract symbol "${sym}" across migrations`);
  }
});

test('Cross-plan alignment: Frontend modules match database columns, PKCE, and atomic RPCs', () => {
  const supabaseJs = fs.readFileSync(path.resolve('frontend/assets/js/core/supabase.js'), 'utf8');
  assert.match(supabaseJs, /flowType:\s*'pkce'/);
  assert.match(supabaseJs, /detectSessionInUrl:\s*true/);

  const portalJs = fs.readFileSync(path.resolve('frontend/assets/js/pages/portal.js'), 'utf8');
  assert.ok(portalJs.includes('document_url'), 'portal.js must read document_url');
  assert.ok(portalJs.includes('email_notifications'), 'portal.js must sync email_notifications');
  assert.ok(portalJs.includes('reminder_notifications'), 'portal.js must sync reminder_notifications');
  assert.ok(!/\.select\([^)]*paid_at/.test(portalJs), 'portal.js must not query non-existent payments.paid_at');

  const stockJs = fs.readFileSync(path.resolve('frontend/assets/js/pages/admin-stock.js'), 'utf8');
  assert.ok(stockJs.includes('admin_adjust_inventory'), 'admin-stock.js must invoke admin_adjust_inventory RPC');
  assert.ok(stockJs.includes("'item_id'") && stockJs.includes('change_amount'), 'admin-stock.js must use item_id and change_amount');

  const billingJs = fs.readFileSync(path.resolve('frontend/assets/js/pages/admin-billing.js'), 'utf8');
  assert.ok(billingJs.includes('admin_create_bill'), 'admin-billing.js must invoke admin_create_bill');
  assert.ok(billingJs.includes('admin_record_payment'), 'admin-billing.js must invoke admin_record_payment');

  const adminJs = fs.readFileSync(path.resolve('frontend/assets/js/pages/admin.js'), 'utf8');
  assert.ok(adminJs.includes('admin_create_walk_in'), 'admin.js must invoke admin_create_walk_in');
  assert.ok(adminJs.includes('admin_bulk_confirm_appointments'), 'admin.js must invoke admin_bulk_confirm_appointments');

  const completeProfileJs = fs.readFileSync(path.resolve('frontend/assets/js/pages/complete-profile.js'), 'utf8');
  assert.ok(completeProfileJs.includes('complete_patient_profile'), 'complete-profile.js must invoke complete_patient_profile');
  assert.ok(completeProfileJs.includes('username_available'), 'complete-profile.js must verify username availability');
});

test('Dashboard RPC fixes: admin_record_payment blocks cancelled/paid bills and admin_create_bill supports walk-ins', () => {
  const fixSql = fs.readFileSync(
    path.join(MIGRATIONS_DIR, '20261128000000_dashboard_rpc_fixes.sql'),
    'utf8'
  );
  assert.match(fixSql, /v_billing\.status\s*=\s*'cancelled'/i);
  assert.match(fixSql, /v_billing\.status\s*=\s*'paid'/i);
  assert.match(fixSql, /a\.patient_id\s+IS\s+NOT\s+DISTINCT\s+FROM\s+p_patient_id/i);
});

test('Google OAuth: complete_patient_profile upserts the profile row instead of failing when it is missing', () => {
  const name = '20261131000000_google_oauth_profile_upsert.sql';
  const { files } = readAllMigrations();
  assert.ok(files.includes(name), `Missing migration ${name}`);
  assert.ok(
    files.indexOf(name) > files.indexOf('20261127000000_cross_plan_alignment.sql'),
    'must run after the earlier definition of the function'
  );

  const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, name), 'utf8');
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.complete_patient_profile\(\s*p_username text,\s*p_full_name text,\s*p_phone text DEFAULT NULL,\s*p_age int DEFAULT NULL\s*\)/);
  assert.match(sql, /INSERT INTO public\.profiles/);
  assert.match(sql, /ON CONFLICT \(id\) DO UPDATE/);
  assert.match(sql, /FROM auth\.users/, 'email and avatar come from auth.users, not the caller');
  assert.match(sql, /raw_user_meta_data->>'picture'/);
  assert.match(sql, /public\.is_valid_username\(v_clean_username\)/);
  assert.match(sql, /lower\(username\) = lower\(v_clean_username\)/);
  assert.match(sql, /p_age < 0 OR p_age > 120/);
  assert.doesNotMatch(sql, /\brole\s*=/i, 'never changes the role');
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.complete_patient_profile\(text, text, text, int\) FROM PUBLIC, anon;/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.complete_patient_profile\(text, text, text, int\) TO authenticated;/);
});
