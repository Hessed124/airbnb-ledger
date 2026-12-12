import { createClient } from '@supabase/supabase-js';

// Hessed124 소유 Supabase 프로젝트 (publishable key 는 공개용 — RLS 로 보호)
const SUPABASE_URL = 'https://lkldzhgljkfsgjjxrvfn.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_yr5D_lW6ynopRV78TZcDCQ_ZdN395cj';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    storage: window.localStorage,
  },
});
