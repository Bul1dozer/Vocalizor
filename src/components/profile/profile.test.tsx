import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const auth = vi.hoisted(() => ({ signOut: vi.fn(), updatePassword: vi.fn() }));
const api = vi.hoisted(() => ({ updateProfile: vi.fn() }));
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('../../lib/api', () => ({ updateProfile: api.updateProfile }));
import ProfilePage from './ProfilePage';
import { useStore } from '../../store/useStore';
import { useSyncStatus } from '../../store/syncStatus';
import { buildAssessment } from '../../audio/classifier';

const user = { id: 'u1', email: 'u1@example.test', display_name: 'Una', avatar_url: null, created_at: '', updated_at: '' };
beforeEach(() => { auth.signOut.mockReset(); auth.updatePassword.mockReset(); api.updateProfile.mockReset(); useStore.setState({ user, isAuthenticated: true, theme: 'dark', assessments: [], practiceSessions: [] }); useSyncStatus.setState({ pending: 0, failed: 0 }); });

describe('ProfilePage', () => {
  it('saves the display name', async () => {
    api.updateProfile.mockResolvedValue({ ok: true, data: null });
    render(<ProfilePage />);
    fireEvent.change(screen.getByLabelText('Display Name'), { target: { value: 'Una R' } });
    fireEvent.click(screen.getByText('Save Changes'));
    await screen.findByText('Saved!');
    expect(api.updateProfile).toHaveBeenCalledWith('u1', { display_name: 'Una R' });
  });
  it('shows a failed save instead of pretending it worked', async () => {
    api.updateProfile.mockResolvedValue({ ok: false, error: { message: 'Could not reach the server.' } });
    render(<ProfilePage />);
    fireEvent.click(screen.getByText('Save Changes'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Could not reach the server/);
    expect(screen.queryByText('Saved!')).toBeNull();
  });
  it('labels the score honestly', () => {
    useStore.setState({ assessments: [buildAssessment('u1', 130, 500, 200, 350, 160, 250, 200, 340, 70)] });
    render(<ProfilePage />);
    expect(screen.getByText('Heuristic match score')).toBeTruthy(); expect(screen.queryByText('Confidence')).toBeNull();
  });
  it('changes the password only when it is long enough and confirmed', async () => {
    auth.updatePassword.mockResolvedValue(undefined);
    render(<ProfilePage />);
    const change = () => fireEvent.click(screen.getAllByText('Change password').find((e) => e.tagName === 'BUTTON')!);
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'abc' } }); change();
    expect(screen.getByRole('alert').textContent).toMatch(/at least 6/);
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'longenough1' } });
    fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: 'different' } }); change();
    expect(screen.getByRole('alert').textContent).toMatch(/do not match/);
    expect(auth.updatePassword).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: 'longenough1' } }); change();
    await waitFor(() => expect(auth.updatePassword).toHaveBeenCalledWith('longenough1'));
    expect((await screen.findByRole('status')).textContent).toMatch(/Password changed/);
  });
  it('states plainly that no audio is stored', () => {
    render(<ProfilePage />);
    expect(screen.getByText(/does/).parentElement!.textContent).toMatch(/not.*record or store audio/);
  });
  it('a failed sign-out is shown instead of being an unhandled error', async () => {
    auth.signOut.mockRejectedValue(new Error('Network request failed'));
    render(<ProfilePage />);
    fireEvent.click(screen.getByText('Sign Out'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Network request failed/);
  });
  it('reassures that unsynced data is kept on the device at sign-out', () => {
    useSyncStatus.setState({ pending: 2, failed: 1 });
    render(<ProfilePage />);
    expect(screen.getByText(/3 items not yet synced/)).toBeTruthy(); expect(screen.getByText(/stay safely on this device/)).toBeTruthy();
  });
});
