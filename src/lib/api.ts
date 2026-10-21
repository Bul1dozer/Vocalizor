import { supabase, isSupabaseConfigured } from './supabase';
import { ok, fail, notConfigured, fromSupabaseError, fromThrown, type Result, type ApiError } from './result';
import type { VoiceAssessment, PracticeSession, ChoirSection, ChoirGroup, ChoirRosterEntry, ChoirInvitation } from '../types';

type Row = Record<string, unknown>;

/** A duplicate primary key means the record from an earlier attempt already persisted. */
function isDuplicatePrimaryKey(error: { code?: string; message?: string; details?: string | null }): boolean {
  if (error.code !== '23505') return false;
  const text = `${error.message ?? ''} ${error.details ?? ''}`;
  return /_pkey/.test(text) || /\(id\)=/.test(text);
}

/**
 * Insert one row. Idempotent by primary key: re-sending a row that already exists
 * resolves as success (`duplicate: true`) so retries can never create duplicates.
 */
async function insertRow(table: string, row: Row): Promise<Result<{ duplicate: boolean }>> {
  if (!isSupabaseConfigured) return notConfigured();
  try {
    const { error, status } = await supabase.from(table).insert(row);
    if (!error) return ok({ duplicate: false });
    if (isDuplicatePrimaryKey(error)) return ok({ duplicate: true });
    return fail(fromSupabaseError(error, status));
  } catch (e) {
    return fail(fromThrown(e));
  }
}

async function selectForUser<T>(table: string, userId: string): Promise<Result<T[]>> {
  if (!isSupabaseConfigured) return notConfigured();
  try {
    const { data, error, status } = await supabase.from(table).select('*').eq('user_id', userId).order('created_at', { ascending: false });
    if (error) return fail(fromSupabaseError(error, status));
    return ok((data ?? []) as T[]);
  } catch (e) {
    return fail(fromThrown(e));
  }
}

export function assessmentRow(a: VoiceAssessment): Row {
  return {
    id: a.id, user_id: a.user_id, lowest_note: a.lowest_note, highest_note: a.highest_note,
    lowest_freq: a.lowest_freq, highest_freq: a.highest_freq, tessitura_low: a.tessitura_low, tessitura_high: a.tessitura_high,
    tessitura_low_freq: a.tessitura_low_freq, tessitura_high_freq: a.tessitura_high_freq,
    speaking_range_low: a.speaking_range_low, speaking_range_high: a.speaking_range_high,
    comfort_zone_low: a.comfort_zone_low, comfort_zone_high: a.comfort_zone_high,
    average_pitch: a.average_pitch, stability_score: a.stability_score,
    primary_voice_type: a.primary_voice_type, secondary_voice_type: a.secondary_voice_type,
    confidence_score: a.confidence_score, created_at: a.created_at,
  };
}

export function practiceSessionRow(s: PracticeSession): Row {
  return {
    id: s.id, user_id: s.user_id, exercise_type: s.exercise_type, voice_type: s.voice_type,
    duration_seconds: s.duration_seconds, notes_hit: s.notes_hit, notes_missed: s.notes_missed,
    accuracy_percentage: s.accuracy_percentage, avg_stability: s.avg_stability, created_at: s.created_at,
  };
}

export const saveAssessment = (a: VoiceAssessment) => insertRow('voice_assessments', assessmentRow(a));
export const savePracticeSession = (s: PracticeSession) => insertRow('practice_sessions', practiceSessionRow(s));
export const fetchAssessments = (userId: string) => selectForUser<VoiceAssessment>('voice_assessments', userId);
export const fetchPracticeSessions = (userId: string) => selectForUser<PracticeSession>('practice_sessions', userId);

export async function updateProfile(userId: string, updates: { display_name?: string }): Promise<Result<null>> {
  if (!isSupabaseConfigured) return notConfigured();
  try {
    const { error, status } = await supabase.from('profiles').update({ ...updates, updated_at: new Date().toISOString() }).eq('id', userId);
    if (error) return fail(fromSupabaseError(error, status));
    return ok(null);
  } catch (e) {
    return fail(fromThrown(e));
  }
}

// ---------------------------------------------------------------------------------------------
// Choirs. Authorization is enforced by the database (RLS + the RPCs in
// supabase/migrations/20261017120000_security_hardening.sql); nothing here relies on hidden buttons.
// There is intentionally NO function that inserts into choir_members: memberships are created only
// by accepting an invitation addressed to the signed-in, email-confirmed account.
// ---------------------------------------------------------------------------------------------

interface PgLikeError { message?: string; code?: string; details?: string | null; hint?: string | null }
type PgResponse<T> = { data: T | null; error: PgLikeError | null; status: number };

/** Stable codes raised by the SQL functions, mapped to messages that are safe to show. */
const RPC_MESSAGES: Record<string, { kind: 'permission' | 'validation'; message: string }> = {
  invitation_invalid: { kind: 'validation', message: 'This invitation is invalid, has expired, was already used, or was sent to a different (or unconfirmed) email address.' },
  invitation_already_pending: { kind: 'validation', message: 'There is already a pending invitation for that email address. Revoke it first to send a new one.' },
  too_many_pending: { kind: 'validation', message: 'This choir has too many pending invitations. Revoke some first.' },
  invalid_email: { kind: 'validation', message: 'Enter a valid email address.' },
  invalid_section: { kind: 'validation', message: 'Choose Soprano, Alto, Tenor or Bass.' },
  not_authorized: { kind: 'permission', message: 'You are not allowed to do that for this choir.' },
  not_authenticated: { kind: 'permission', message: 'Please sign in again.' },
};

export function fromRpcError(error: PgLikeError, status?: number): ApiError {
  const known = error.message ? RPC_MESSAGES[error.message] : undefined;
  if (known) return { kind: known.kind, message: known.message, retryable: false, code: error.code, detail: error.message };
  return fromSupabaseError(error, status);
}

async function call<T>(op: () => PromiseLike<PgResponse<T>>): Promise<Result<T>> {
  if (!isSupabaseConfigured) return notConfigured();
  try {
    const { data, error, status } = await op();
    if (error) return fail(fromRpcError(error, status));
    return ok(data as T);
  } catch (e) {
    return fail(fromThrown(e));
  }
}

const notAllowed = (): Result<never> => fail({ kind: 'permission', retryable: false, message: RPC_MESSAGES.not_authorized.message });

export const createChoir = (name: string, adminUserId: string) =>
  call<ChoirGroup>(() => supabase.from('choir_groups').insert({ name, admin_user_id: adminUserId }).select().single());

/** Choirs the signed-in user administers or belongs to. RLS decides what is visible; no filter is needed. */
export const fetchChoirs = () =>
  call<ChoirGroup[]>(() => supabase.from('choir_groups').select('*').order('created_at', { ascending: false }));

export const fetchChoirRoster = (choirId: string) =>
  call<ChoirRosterEntry[]>(() => supabase.rpc('get_choir_roster', { p_choir_id: choirId }));

// Never `select('*')`: token_hash is deliberately unreadable and `*` would be refused.
const INVITATION_COLUMNS = 'id, choir_id, email, section, status, invited_by, created_at, expires_at, responded_at';
export const fetchChoirInvitations = (choirId: string) =>
  call<ChoirInvitation[]>(() => supabase.from('choir_invitations').select(INVITATION_COLUMNS).eq('choir_id', choirId).order('created_at', { ascending: false }));

export interface CreatedInvitation { invitationId: string; token: string; expiresAt: string }
/** The raw token is returned exactly once. Only its hash is stored, so it cannot be shown again. */
export async function createChoirInvitation(choirId: string, email: string, section: ChoirSection): Promise<Result<CreatedInvitation>> {
  const r = await call<{ invitation_id: string; token: string; expires_at: string }[]>(() =>
    supabase.rpc('create_choir_invitation', { p_choir_id: choirId, p_email: email, p_section: section }));
  if (!r.ok) return r;
  const row = r.data?.[0];
  if (!row) return fail({ kind: 'unknown', retryable: false, message: 'The invitation could not be created. Please try again.' });
  return ok({ invitationId: row.invitation_id, token: row.token, expiresAt: row.expires_at });
}

/** The token travels in the URL fragment, which browsers never send to servers or put in access logs. */
export const buildInvitationLink = (origin: string, token: string) => `${origin}/choir/join#token=${encodeURIComponent(token)}`;

export const revokeChoirInvitation = (invitationId: string) =>
  call<boolean>(() => supabase.rpc('revoke_choir_invitation', { p_invitation_id: invitationId }));

export async function previewChoirInvitation(token: string): Promise<Result<{ choirName: string; section: ChoirSection; expiresAt: string }>> {
  const r = await call<{ choir_name: string; section: ChoirSection; expires_at: string }[]>(() => supabase.rpc('preview_choir_invitation', { p_token: token }));
  if (!r.ok) return r;
  const row = r.data?.[0];
  if (!row) return fail(fromRpcError({ message: 'invitation_invalid' }));
  return ok({ choirName: row.choir_name, section: row.section, expiresAt: row.expires_at });
}

export const acceptChoirInvitation = (token: string, shareVoiceSummary: boolean) =>
  call<string>(() => supabase.rpc('accept_choir_invitation', { p_token: token, p_share_summary: shareVoiceSummary }));

export const declineChoirInvitation = (token: string) =>
  call<boolean>(() => supabase.rpc('decline_choir_invitation', { p_token: token }));

export const setMyChoirSharing = (choirId: string, share: boolean) =>
  call<boolean>(() => supabase.rpc('set_my_choir_sharing', { p_choir_id: choirId, p_share: share }));

/** Admin only (RLS). UPDATE/DELETE that RLS filters out affect zero rows, so zero rows means "not allowed". */
export async function updateMemberSection(choirId: string, userId: string, section: ChoirSection): Promise<Result<null>> {
  const r = await call<{ id: string }[]>(() => supabase.from('choir_members').update({ section }).eq('choir_id', choirId).eq('user_id', userId).select('id'));
  if (!r.ok) return r;
  return r.data && r.data.length > 0 ? ok(null) : notAllowed();
}

/** An admin removes a member, or a member removes themself (leaves). */
export async function removeChoirMember(choirId: string, userId: string): Promise<Result<null>> {
  const r = await call<{ id: string }[]>(() => supabase.from('choir_members').delete().eq('choir_id', choirId).eq('user_id', userId).select('id'));
  if (!r.ok) return r;
  return r.data && r.data.length > 0 ? ok(null) : notAllowed();
}
