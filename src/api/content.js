import { supabase } from './supabaseClient';

// Home / About / Contact pages
export async function getClinicInfo() {
  const { data, error } = await supabase.from('clinic_info').select('*').eq('id', 1).single();
  if (error) throw error;
  return data;
}

// Home page -> "Featured services"
export async function getFeaturedServices() {
  const { data, error } = await supabase
    .from('services').select('*').eq('is_active', true).eq('is_featured', true).order('name');
  if (error) throw error;
  return data;
}

// Services page -> "All the services offered by the clinic"
export async function getAllServices() {
  const { data, error } = await supabase
    .from('services').select('*').eq('is_active', true).order('name');
  if (error) throw error;
  return data;
}

// About -> Dental Team / Dentists
export async function getDentists() {
  const { data, error } = await supabase
    .from('dentists').select('*').eq('is_active', true).order('full_name');
  if (error) throw error;
  return data;
}
