import { describe, it, expect, vi, beforeEach } from 'vitest';

const rpc = vi.fn();
const chain = { update: vi.fn(), delete: vi.fn(), select: vi.fn(), eq: vi.fn(), order: vi.fn(), insert: vi.fn(), single: vi.fn() };
const from = vi.fn();
vi.mock('./supabase', () => ({ isSupabaseConfigured: true, supabase: { rpc: (...a: unknown[]) => rpc(...a), from: (...a: unknown[]) => from(...a) } }));

import * as api from './api';
import { extractInvitationToken } from './invitation';

const TOKEN = 'a'.repeat(64);
beforeEach(() => { rpc.mockReset(); from.mockReset(); Object.values(chain).forEach((f) => f.mockReset()); });

describe('invitation RPC wrappers', () => {
  it('createChoirInvitation passes only choir, email and section, and returns the one-time token', async () => {
    rpc.mockResolvedValue({ data: [{ invitation_id: 'i1', token: TOKEN, expires_at: '2026-10-24T00:00:00Z' }], error: null, status: 200 });
    const r = await api.createChoirInvitation('c1', 'a@example.test', 'Tenor');
    expect(rpc).toHaveBeenCalledWith('create_choir_invitation', { p_choir_id: 'c1', p_email: 'a@example.test', p_section: 'Tenor' });
    expect(r).toEqual({ ok: true, data: { invitationId: 'i1', token: TOKEN, expiresAt: '2026-10-24T00:00:00Z' } });
  });

  it('maps stable SQL error codes to safe user messages', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'invitation_invalid', code: 'P0001' }, status: 400 });
    const r = await api.acceptChoirInvitation(TOKEN, false);
    expect(r.ok).toBe(false);
    if (!r.ok) { expect(r.error.kind).toBe('validation'); expect(r.error.message).toMatch(/invalid, has expired, was already used/); expect(r.error.retryable).toBe(false); }
  });

  it('classifies not_authorized as a permission error', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'not_authorized', code: '42501' }, status: 403 });
    const r = await api.fetchChoirRoster('c1');
    expect(r.ok === false && r.error.kind).toBe('permission');
  });

  it('accept sends the opt-in flag explicitly (default is NOT sharing)', async () => {
    rpc.mockResolvedValue({ data: 'c1', error: null, status: 200 });
    await api.acceptChoirInvitation(TOKEN, false);
    expect(rpc).toHaveBeenCalledWith('accept_choir_invitation', { p_token: TOKEN, p_share_summary: false });
  });

  it('a preview that returns no row is reported as an invalid invitation', async () => {
    rpc.mockResolvedValue({ data: [], error: null, status: 200 });
    const r = await api.previewChoirInvitation(TOKEN);
    expect(r.ok).toBe(false);
  });

  it('turns an unreachable server into a retryable network error', async () => {
    rpc.mockRejectedValue(new Error('Failed to fetch'));
    const r = await api.fetchChoirRoster('c1');
    expect(r.ok === false && r.error.kind).toBe('network');
  });
});

describe('direct table helpers', () => {
  it('invitation list never uses select(*) (token_hash is unreadable)', async () => {
    const order = vi.fn().mockResolvedValue({ data: [], error: null, status: 200 });
    const eq = vi.fn(() => ({ order }));
    const select = vi.fn((cols: string) => ({ eq, cols }));
    from.mockReturnValue({ select });
    await api.fetchChoirInvitations('c1');
    expect(select.mock.calls[0][0]).not.toContain('*');
    expect(select.mock.calls[0][0]).not.toContain('token_hash');
  });

  it('removeChoirMember treats zero affected rows as "not allowed" (RLS hides rows instead of raising)', async () => {
    const select = vi.fn().mockResolvedValue({ data: [], error: null, status: 200 });
    const eq2 = vi.fn(() => ({ select }));
    const eq1 = vi.fn(() => ({ eq: eq2 }));
    from.mockReturnValue({ delete: () => ({ eq: eq1 }) });
    const r = await api.removeChoirMember('c1', 'u1');
    expect(r.ok === false && r.error.kind).toBe('permission');
  });

  it('updateMemberSection succeeds when a row was updated', async () => {
    const select = vi.fn().mockResolvedValue({ data: [{ id: 'm1' }], error: null, status: 200 });
    const eq2 = vi.fn(() => ({ select }));
    const eq1 = vi.fn(() => ({ eq: eq2 }));
    from.mockReturnValue({ update: () => ({ eq: eq1 }) });
    expect((await api.updateMemberSection('c1', 'u1', 'Alto')).ok).toBe(true);
  });

  it('there is no client function that inserts a membership', () => {
    expect('addChoirMember' in api).toBe(false);
    expect('fetchChoirMembers' in api).toBe(false);
  });
});

describe('invitation links', () => {
  it('puts the token in the URL fragment, never the query string', () => {
    const link = api.buildInvitationLink('https://app.example', TOKEN);
    expect(link).toBe(`https://app.example/choir/join#token=${TOKEN}`);
    expect(new URL(link).search).toBe('');
  });
  it('extracts a token from a pasted link or bare code, and rejects junk', () => {
    expect(extractInvitationToken(`https://x/choir/join#token=${TOKEN}`)).toBe(TOKEN);
    expect(extractInvitationToken(`  ${TOKEN.toUpperCase()}  `)).toBe(TOKEN);
    expect(extractInvitationToken('hello')).toBeNull();
    expect(extractInvitationToken('abc123')).toBeNull();
  });
});
