import { supabase } from './supabaseClient.js';

// ---------- PART 1: Read records (mine / one patient's) ----------
// Medical records (public.medical_records)
// Patients: read own. Linked dentist (dentists.profile_id = auth.uid()): read
// own patients. Admin: full access (enforced by RLS).

export async function getMyMedicalRecords() {
  const { data, error } = await supabase
    .from('medical_records')
    .select('*, dentist:dentists(full_name, specialization)')
    .order('record_date', { ascending: false });
  if (error) throw error;
  return data;
}

// Admin / dentist: records for one patient
export async function listPatientRecords(patientId) {
  const { data, error } = await supabase
    .from('medical_records')
    .select('*, dentist:dentists(full_name)')
    .eq('patient_id', patientId)
    .order('record_date', { ascending: false });
  if (error) throw error;
  return data;
}

// ---------- PART 2: Write records (create / update / delete) ----------
// Admin / dentist: create a record (document_url = Diagnostic & Documents)
export async function createMedicalRecord({ patientId, dentistId, diagnosis, treatment, notes, documentUrl }) {
  const payload = {
    patient_id: patientId,
    dentist_id: dentistId ?? null,
    diagnosis,
    treatment,
    notes: notes ?? null,
    document_url: documentUrl ?? null,
  };
  let { data, error } = await supabase.from('medical_records').insert(payload).select().single();
  if (error && /column .* does not exist|schema cache/i.test(error.message)) {
    const base = { ...payload };
    delete base.document_url;
    ({ data, error } = await supabase.from('medical_records').insert(base).select().single());
  }
  if (error) throw error;
  return data;
}

export async function updateMedicalRecord(id, { diagnosis, treatment, notes, documentUrl }) {
  const patch = {};
  if (diagnosis !== undefined) patch.diagnosis = diagnosis;
  if (treatment !== undefined) patch.treatment = treatment;
  if (notes !== undefined) patch.notes = notes;
  if (documentUrl !== undefined) patch.document_url = documentUrl;
  let { data, error } = await supabase.from('medical_records').update(patch).eq('id', id).select().single();
  if (error && /column .* does not exist|schema cache/i.test(error.message)) {
    const base = { ...patch };
    delete base.document_url;
    ({ data, error } = await supabase.from('medical_records').update(base).eq('id', id).select().single());
  }
  if (error) throw error;
  return data;
}

export async function deleteMedicalRecord(id) {
  const { error } = await supabase.from('medical_records').delete().eq('id', id);
  if (error) throw error;
}
