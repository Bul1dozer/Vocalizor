import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../../lib/api')>('../../lib/api');
  return {
    ...actual,
    fetchChoirs: vi.fn(), fetchChoirRoster: vi.fn(), fetchChoirInvitations: vi.fn(), createChoirInvitation: vi.fn(), revokeChoirInvitation: vi.fn(),
    updateMemberSection: vi.fn(), removeChoirMember: vi.fn(), setMyChoirSharing: vi.fn(), createChoir: vi.fn(),
    previewChoirInvitation: vi.fn(), acceptChoirInvitation: vi.fn(), declineChoirInvitation: vi.fn(),
  };
});
import * as api from '../../lib/api';
import ChoirMode from './ChoirMode';
import JoinChoir from './JoinChoir';
import { useStore } from '../../store/useStore';

const m = vi.mocked(api);
const TOKEN = 'b'.repeat(64);
const user = { id: 'me', email: 'me@example.test', display_name: 'Me', avatar_url: null, created_at: '', updated_at: '' };
const choir = (admin: string) => ({ id: 'c1', name: 'Alpha', admin_user_id: admin, created_at: '2026-01-01T00:00:00Z' });
const entry = (over: object = {}) => ({ user_id: 'u2', display_name: 'Bob', section: 'Tenor' as const, voice_type: null, confidence_score: null, joined_at: '', is_you: false, ...over });

beforeEach(() => {
  vi.clearAllMocks();
  useStore.setState({ user, isAuthenticated: true, theme: 'dark' });
  m.fetchChoirInvitations.mockResolvedValue({ ok: true, data: [] });
});

const renderChoir = () => render(<MemoryRouter><ChoirMode /></MemoryRouter>);

describe('ChoirMode', () => {
  it('admin: creates an invitation, shows the one-time link with the token in the fragment, and never asks for a voice type or confidence', async () => {
    m.fetchChoirs.mockResolvedValue({ ok: true, data: [choir('me')] });
    m.fetchChoirRoster.mockResolvedValue({ ok: true, data: [entry()] });
    m.createChoirInvitation.mockResolvedValue({ ok: true, data: { invitationId: 'i1', token: TOKEN, expiresAt: '2026-10-24T00:00:00Z' } });
    renderChoir();
    fireEvent.click(await screen.findByText('Alpha'));
    expect(screen.queryByText(/confidence:/i)).toBeNull();
    fireEvent.change(screen.getByLabelText('Singer email'), { target: { value: 'new@example.test' } });
    fireEvent.click(screen.getByText('Create invitation link'));
    expect(m.createChoirInvitation).toHaveBeenCalledWith('c1', 'new@example.test', 'Tenor');
    const link = (await screen.findByLabelText('Invitation link')) as HTMLInputElement;
    expect(link.value).toContain(`/choir/join#token=${TOKEN}`);
    expect(screen.getByText(/only once/)).toBeTruthy();
  });

  it('admin sees a voice summary only when the member shared it', async () => {
    m.fetchChoirs.mockResolvedValue({ ok: true, data: [choir('me')] });
    m.fetchChoirRoster.mockResolvedValue({ ok: true, data: [entry({ voice_type: 'Tenor', confidence_score: 80 }), entry({ user_id: 'u3', display_name: 'Gina' })] });
    renderChoir();
    fireEvent.click(await screen.findByText('Alpha'));
    expect(await screen.findByText(/suggested Tenor · heuristic score 80%/)).toBeTruthy();
    expect(screen.getByText(/voice summary not shared/)).toBeTruthy();
  });

  it('member: no invite form and no remove controls, but can leave and control sharing', async () => {
    m.fetchChoirs.mockResolvedValue({ ok: true, data: [choir('someone-else')] });
    m.fetchChoirRoster.mockResolvedValue({ ok: true, data: [entry({ user_id: 'me', display_name: 'Me', is_you: true }), entry()] });
    m.setMyChoirSharing.mockResolvedValue({ ok: true, data: true });
    renderChoir();
    fireEvent.click(await screen.findByText('Alpha'));
    await screen.findByText('Bob');
    expect(screen.queryByText('Create invitation link')).toBeNull();
    expect(screen.queryByText('Remove')).toBeNull();
    expect(screen.queryByLabelText(/Section for/)).toBeNull();
    expect(screen.getByText('Leave this choir')).toBeTruthy();
    const box = screen.getByRole('checkbox') as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    expect(m.setMyChoirSharing).toHaveBeenCalledWith('c1', true);
  });

  it('shows a readable error when loading fails', async () => {
    m.fetchChoirs.mockResolvedValue({ ok: false, error: { kind: 'permission', retryable: false, message: 'You are not allowed to do that for this choir.' } });
    renderChoir();
    expect((await screen.findByRole('alert')).textContent).toMatch(/not allowed/);
  });
});

describe('JoinChoir', () => {
  const renderJoin = () => render(<MemoryRouter><JoinChoir /></MemoryRouter>);

  it('previews, removes the token from the address bar, and accepts WITHOUT sharing by default', async () => {
    window.history.replaceState(null, '', `/choir/join#token=${TOKEN}`);
    m.previewChoirInvitation.mockResolvedValue({ ok: true, data: { choirName: 'Alpha', section: 'Tenor', expiresAt: '2026-10-24T00:00:00Z' } });
    m.acceptChoirInvitation.mockResolvedValue({ ok: true, data: 'c1' });
    renderJoin();
    expect(window.location.hash).toBe('');
    await screen.findByText('Alpha');
    expect(m.previewChoirInvitation).toHaveBeenCalledWith(TOKEN);
    fireEvent.click(screen.getByText('Accept'));
    expect(m.acceptChoirInvitation).toHaveBeenCalledWith(TOKEN, false);
  });

  it('shares the voice summary only after the box is ticked', async () => {
    window.history.replaceState(null, '', `/choir/join#token=${TOKEN}`);
    m.previewChoirInvitation.mockResolvedValue({ ok: true, data: { choirName: 'Alpha', section: 'Alto', expiresAt: '' } });
    m.acceptChoirInvitation.mockResolvedValue({ ok: true, data: 'c1' });
    renderJoin();
    await screen.findByText('Alpha');
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByText('Accept'));
    expect(m.acceptChoirInvitation).toHaveBeenCalledWith(TOKEN, true);
  });

  it('can decline', async () => {
    window.history.replaceState(null, '', `/choir/join#token=${TOKEN}`);
    m.previewChoirInvitation.mockResolvedValue({ ok: true, data: { choirName: 'Alpha', section: 'Alto', expiresAt: '' } });
    m.declineChoirInvitation.mockResolvedValue({ ok: true, data: true });
    renderJoin();
    await screen.findByText('Alpha');
    fireEvent.click(screen.getByText('Decline'));
    await waitFor(() => expect(screen.getByText(/You declined/)).toBeTruthy());
    expect(m.acceptChoirInvitation).not.toHaveBeenCalled();
  });

  it('explains an invalid, expired or wrong-account invitation without revealing which', async () => {
    window.history.replaceState(null, '', `/choir/join#token=${TOKEN}`);
    m.previewChoirInvitation.mockResolvedValue({ ok: false, error: { kind: 'validation', retryable: false, message: 'This invitation is invalid, has expired, was already used, or was sent to a different (or unconfirmed) email address.' } });
    renderJoin();
    expect((await screen.findByRole('alert')).textContent).toMatch(/invalid, has expired/);
  });

  it('without a token it makes no request', () => {
    window.history.replaceState(null, '', '/choir/join');
    renderJoin();
    expect(screen.getByRole('alert').textContent).toMatch(/needs an invitation link/);
    expect(m.previewChoirInvitation).not.toHaveBeenCalled();
  });
});
