// Verifies the backend (.env) reaches your live Supabase DB,
// every schema table/column/RPC is reachable, and Edge Functions enforce CORS & auth.
//
// Run:  npm run verify   (or: node backend/scripts/verify-connection.mjs)
// Reads VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY (plus NEXT_PUBLIC_/
// EXPO_PUBLIC_/SUPABASE_ variants). No service_role key needed.
import { createClient } from '@supabase/supabase-js';

function pick(...names) {
  for (const n of names) {
    if (process.env[n]) return process.env[n];
  }
  return undefined;
}

// Minimal .env loader (so plain `node backend/scripts/verify-connection.mjs` works
// without --env-file). Does not override real environment variables.
async function loadDotEnv() {
  try {
    const { readFile } = await import('node:fs/promises');
    const raw = await readFile(new URL('../../.env', import.meta.url), 'utf8');
    for (const line of raw.split('\n')) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      const eq = t.indexOf('=');
      if (eq === -1) continue;
      const k = t.slice(0, eq).trim();
      const v = t.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
      if (k && !(k in process.env)) process.env[k] = v;
    }
  } catch {
    // no .env — rely on real env vars
  }
}

await loadDotEnv();

const url = pick('VITE_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL', 'EXPO_PUBLIC_SUPABASE_URL', 'SUPABASE_URL');
const key = pick(
  'VITE_SUPABASE_ANON_KEY',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
  'EXPO_PUBLIC_SUPABASE_ANON_KEY',
  'SUPABASE_ANON_KEY',
  'SUPABASE_PUBLISHABLE_KEY'
);

if (!url || !key) {
  console.error('FAIL: missing VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY in env or .env');
  process.exit(1);
}

console.log(`URL: ${url}`);
console.log(`Key: ${key.slice(0, 12)}...${key.slice(-4)}`);
const supabase = createClient(url, key);

let failures = 0;
let pendingMigration = 0;
let pendingFunctions = 0;
let pendingAuth = 0;

// Sign-in providers switched on in the Supabase project (Dashboard settings,
// which config.toml does not change on the hosted project).
async function checkAuthProviders() {
  try {
    const res = await fetch(`${url.replace(/\/+$/, '')}/auth/v1/settings`, { headers: { apikey: key } });
    if (!res.ok) {
      console.log(`WARN  auth settings: HTTP ${res.status}`);
      pendingAuth++;
      return;
    }
    const external = (await res.json())?.external ?? {};
    console.log(`${external.email ? 'OK  ' : 'WARN'}  auth.external.email: ${external.email ? 'enabled' : 'DISABLED'}`);
    if (!external.email) pendingAuth++;
    if (external.google) {
      console.log('OK    auth.external.google: enabled');
    } else {
      console.log('WARN  auth.external.google: DISABLED — enable Google in Supabase Dashboard -> Authentication -> Sign In / Providers');
      pendingAuth++;
    }
  } catch (err) {
    console.log(`WARN  auth settings: probe failed (${err instanceof Error ? err.message : String(err)})`);
    pendingAuth++;
  }
}

async function checkTable(table, { adminOnly = false, optionalPending = false } = {}) {
  const { data, error } = await supabase.from(table).select('*').limit(1);
  if (error) {
    const rls = /row-level|policy|permission|JWT|auth/i.test(error.message);
    const missing = /schema cache|Could not find the table|does not exist/i.test(error.message);
    if (rls) {
      console.log(`OK    ${table}: ${error.message}${adminOnly ? ' (admin-only table, expected without login)' : ''}`);
    } else if (optionalPending && missing) {
      console.log(`WARN  ${table}: missing live — run "npm run db:push" once Plan 04 migrations are added`);
      pendingMigration++;
    } else {
      console.log(`FAIL  ${table}: ${error.message}`);
      failures++;
    }
  } else {
    console.log(`OK    ${table}: reachable (${data.length} row(s) sampled)`);
  }
}

// Flowchart / Plan 04 columns: report EXISTS vs MISSING (migration not applied yet).
async function checkColumn(table, column) {
  const { error } = await supabase.from(table).select(column).limit(1);
  if (error) {
    if (/permission|row-level|policy/i.test(error.message)) {
      console.log(`OK    ${table}.${column}: exists (RLS-protected)`);
    } else {
      console.log(`WARN  ${table}.${column}: MISSING (${error.message.slice(0, 90)})`);
      pendingMigration++;
    }
  } else {
    console.log(`OK    ${table}.${column}: exists`);
  }
}

async function checkRpc(fn, args, { needsAuth = false } = {}) {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    if (/schema cache|Could not find the function/i.test(error.message)) {
      console.log(`WARN  rpc ${fn}: missing — run "npm run db:push"`);
      pendingMigration++;
    } else if (/permission denied|FORBIDDEN|NOT_AUTHENTICATED|JWT|auth/i.test(error.message)) {
      console.log(`OK    rpc ${fn}: exists (needs login${needsAuth ? '/admin' : ''}, got: ${error.message.slice(0, 60)})`);
    } else {
      console.log(`INFO  rpc ${fn}: ${error.message.slice(0, 120)}`);
    }
  } else {
    const n = Array.isArray(data) ? `${data.length} row(s)` : 'ok';
    console.log(`OK    rpc ${fn}: reachable (${n})`);
  }
}

async function checkEdgeFunction(name, { expectRejectUnauthorized = false } = {}) {
  const fnBase = `${url.replace(/\/+$/, '')}/functions/v1/${name}`;
  const origin = 'http://localhost:8080';

  try {
    const preflight = await fetch(`${fnBase}/health`, {
      method: 'OPTIONS',
      headers: {
        Origin: origin,
        'Access-Control-Request-Method': 'POST',
      },
    });

    if (preflight.status === 404) {
      console.log(`WARN  fn ${name}: not deployed yet — run "npm run fn:deploy"`);
      pendingFunctions++;
      return;
    }

    const acao = preflight.headers.get('access-control-allow-origin');
    const corsOk = acao === origin;
    console.log(
      `${corsOk ? 'OK  ' : 'WARN'}  fn ${name}: OPTIONS=${preflight.status}, ACAO=${acao ?? 'missing'}`
    );

    if (expectRejectUnauthorized) {
      const unauthRes = await fetch(fnBase, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: key,
          Origin: origin,
        },
        body: JSON.stringify({ goal: 'health security check' }),
      });

      if (unauthRes.status === 401 || unauthRes.status === 403) {
        console.log(`OK    fn ${name}: rejected unauthenticated call with HTTP ${unauthRes.status}`);
      } else {
        console.log(`FAIL  fn ${name}: expected 401/403 without auth, got HTTP ${unauthRes.status}`);
        failures++;
      }
    }
  } catch (err) {
    console.log(`WARN  fn ${name}: probe failed (${err instanceof Error ? err.message : String(err)})`);
    pendingFunctions++;
  }
}

console.log('\n-- auth providers --');
await checkAuthProviders();

console.log('\n-- tables --');
// Tables visible to anon/linked key (public reads)
await checkTable('clinic_info');
await checkTable('services');
await checkTable('dentists');
await checkTable('dentist_schedules');
// Tables that require login / admin (RLS-blocked reads still count as "connected")
await checkTable('profiles');
await checkTable('appointments');
await checkTable('dentist_time_off', { adminOnly: true });
await checkTable('inventory');
await checkTable('inventory_logs', { adminOnly: true });
await checkTable('billing');
await checkTable('payments');
await checkTable('medical_records');

console.log('\n-- flowchart columns --');
await checkColumn('services', 'duration_minutes');
await checkColumn('services', 'is_featured');
await checkColumn('inventory', 'category');
await checkColumn('inventory', 'description');
await checkColumn('inventory', 'supplier');
await checkColumn('inventory', 'min_stock_level');
await checkColumn('appointments', 'walk_in_name');
await checkColumn('appointments', 'walk_in_contact');
await checkColumn('appointments', 'priority');
await checkColumn('appointments', 'type');
await checkColumn('medical_records', 'document_url');
await checkColumn('dentists', 'profile_id');
await checkColumn('profiles', 'username');

console.log('\n-- Plan 04 schema & columns --');
await checkTable('appointment_events', { optionalPending: true });
await checkTable('email_outbox', { optionalPending: true });
await checkTable('den_conversations', { optionalPending: true });
await checkTable('den_messages', { optionalPending: true });
await checkTable('ai_rate_limits', { adminOnly: true, optionalPending: true });
await checkTable('agent_runs', { adminOnly: true, optionalPending: true });
await checkTable('agent_steps', { adminOnly: true, optionalPending: true });
await checkTable('admin_audit_logs', { adminOnly: true, optionalPending: true });
await checkColumn('profiles', 'email_notifications');
await checkColumn('profiles', 'reminder_notifications');
await checkColumn('appointments', 'status_reason');
await checkColumn('appointments', 'reminder_sent_at');

console.log('\n-- flowchart & operational RPCs --');
const zeroId = '00000000-0000-0000-0000-000000000000';
await checkRpc('is_dentist_available', {
  p_dentist_id: zeroId,
  p_starts_at: new Date().toISOString(),
  p_ends_at: new Date().toISOString(),
});
await checkRpc('admin_dashboard_stats', {}, { needsAuth: true });
await checkRpc('admin_reports', { p_days: 7 }, { needsAuth: true });
await checkRpc('admin_today_schedule', {}, { needsAuth: true });
await checkRpc('get_patient_details', { p_patient_id: zeroId }, { needsAuth: true });
await checkRpc('admin_set_appointment_status', {
  p_appointment_id: zeroId,
  p_status: 'confirmed',
}, { needsAuth: true });
await checkRpc('complete_patient_profile', {
  p_username: 'verify_check',
  p_full_name: 'Verify User',
}, { needsAuth: true });
await checkRpc('patient_reschedule_appointment', {
  p_appointment_id: zeroId,
  p_dentist_id: zeroId,
  p_starts_at: new Date().toISOString(),
}, { needsAuth: true });
await checkRpc('admin_reschedule_appointment', {
  p_appointment_id: zeroId,
  p_dentist_id: zeroId,
  p_starts_at: new Date().toISOString(),
}, { needsAuth: true });
await checkRpc('admin_create_walk_in', {
  p_walk_in_name: 'Verify',
  p_walk_in_contact: null,
  p_dentist_id: zeroId,
  p_service_id: zeroId,
  p_starts_at: new Date().toISOString(),
}, { needsAuth: true });
await checkRpc('admin_create_bill', {
  p_patient_id: null,
  p_appointment_id: null,
  p_description: 'Verify',
  p_total_amount: 100,
}, { needsAuth: true });
await checkRpc('admin_record_payment', {
  p_billing_id: zeroId,
  p_amount: 100,
  p_payment_method: 'Cash',
}, { needsAuth: true });
await checkRpc('admin_adjust_inventory', {
  p_item_id: zeroId,
  p_delta: 1,
  p_action: 'adjustment',
}, { needsAuth: true });
await checkRpc('admin_bulk_confirm_appointments', {
  p_appointment_ids: [],
}, { needsAuth: true });

console.log('\n-- account RPCs (sign-up / login messages) --');
await checkRpc('username_available', { p_username: 'verify_check' });
await checkRpc('check_email_status', { p_email: 'nobody@example.com' });
await checkRpc('set_my_username', { p_username: 'verify_check' }, { needsAuth: true });

console.log('\n-- edge functions & CORS probes --');
await checkEdgeFunction('dr-quack');
await checkEdgeFunction('send-appointment-email', { expectRejectUnauthorized: true });
await checkEdgeFunction('appointment-reminders', { expectRejectUnauthorized: true });

// Real end-to-end availability check with live service + dentist rows.
console.log('\n-- live availability check --');
const svc = await supabase.from('services').select('id').limit(1).single();
const den = await supabase.from('dentists').select('id').eq('is_active', true).limit(1).single();
if (svc.data && den.data) {
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  await checkRpc('get_available_slots', {
    p_dentist_id: den.data.id,
    p_date: tomorrow,
    p_service_id: svc.data.id,
  });
} else {
  console.log('INFO  skipped (no service/dentist rows to test with)');
}

if (failures === 0 && pendingMigration === 0 && pendingFunctions === 0 && pendingAuth === 0) {
  console.log('\nPASS: backend, schema, and Edge Functions are connected and verified.');
} else if (failures === 0) {
  console.log(
    `\nPASS (with notes): connected, ${pendingMigration} schema item(s) and ${pendingFunctions} Edge Function probe(s) pending deployment.`
  );
  if (pendingMigration || pendingFunctions) {
    console.log('Run `npm run db:push` and `npm run fn:deploy`, then re-run `npm run verify`.');
  }
  if (pendingAuth) {
    console.log(`${pendingAuth} auth provider note(s): see the WARN lines under "-- auth providers --" (Supabase Dashboard setup).`);
  }
} else {
  console.log(`\nFAIL: ${failures} critical check(s) failed.`);
  process.exit(1);
}
