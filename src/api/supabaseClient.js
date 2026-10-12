import { createClient } from '@supabase/supabase-js';

// Only the ANON key goes in frontend code. Never put the service_role key here.
export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_ANON_KEY
);
