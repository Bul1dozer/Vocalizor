import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({ signUp: vi.fn(), signIn: vi.fn(), resetPassword: vi.fn(), updatePassword: vi.fn() }));
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => api }));
import AuthPage from './AuthPage';
import SetNewPassword from './SetNewPassword';
import { useAuthFlow } from '../../store/authFlow';

beforeEach(() => { Object.values(api).forEach((f) => f.mockReset()); useAuthFlow.setState({ recovery: true }); });
const fill = (email: string, pw?: string) => {
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: email } });
  if (pw !== undefined) fireEvent.change(screen.getByLabelText('Password'), { target: { value: pw } });
};

describe('AuthPage', () => {
  it('uses the product name and properly labelled fields', () => {
    render(<AuthPage />);
    expect(screen.getByRole('heading', { name: 'Vocalizor' })).toBeTruthy();
    expect(screen.queryByText(/Voice Profile Analyzer/)).toBeNull();
    expect((screen.getByLabelText('Email') as HTMLInputElement).type).toBe('email');
    expect((screen.getByLabelText('Password') as HTMLInputElement).autocomplete).toBe('current-password');
  });
  it('signs in and shows a failure as an alert', async () => {
    api.signIn.mockRejectedValue(new Error('Invalid login credentials'));
    render(<AuthPage />); fill('a@example.test', 'wrong1');
    fireEvent.click(screen.getByRole('button', { name: 'Sign In' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Invalid login credentials/);
    expect(api.signIn).toHaveBeenCalledWith('a@example.test', 'wrong1');
  });
  it('after sign-up it tells the user to confirm by email, without revealing whether the address already exists', async () => {
    api.signUp.mockResolvedValue({ needsConfirmation: true });
    render(<AuthPage />);
    fireEvent.click(screen.getByText(/Don't have an account/));
    expect((screen.getByLabelText('Password') as HTMLInputElement).autocomplete).toBe('new-password');
    fill('new@example.test', 'secret1');
    fireEvent.click(screen.getByRole('button', { name: 'Create Account' }));
    const note = await screen.findByRole('status');
    expect(note.textContent).toMatch(/check your email for a confirmation link/i);
    expect(note.textContent).not.toMatch(/already (exists|registered)/i);
  });
  it('shows no confirmation message when sign-up signs the user straight in', async () => {
    api.signUp.mockResolvedValue({ needsConfirmation: false });
    render(<AuthPage />);
    fireEvent.click(screen.getByText(/Don't have an account/)); fill('new@example.test', 'secret1');
    fireEvent.click(screen.getByRole('button', { name: 'Create Account' }));
    await waitFor(() => expect(api.signUp).toHaveBeenCalled());
    expect(screen.queryByRole('status')).toBeNull();
  });
  it('forgot-password asks only for the email and gives the same neutral message for any address', async () => {
    api.resetPassword.mockResolvedValue(undefined);
    render(<AuthPage />);
    fireEvent.click(screen.getByText('Forgot your password?'));
    expect(screen.queryByLabelText('Password')).toBeNull();
    fill('anyone@example.test');
    fireEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect((await screen.findByRole('status')).textContent).toMatch(/If an account exists for that address/);
    expect(api.resetPassword).toHaveBeenCalledWith('anyone@example.test');
    fireEvent.click(screen.getByText('Back to sign in'));
    expect(screen.getByLabelText('Password')).toBeTruthy();
  });
  it('surfaces a real reset failure such as rate limiting', async () => {
    api.resetPassword.mockRejectedValue(new Error('Email rate limit exceeded'));
    render(<AuthPage />); fireEvent.click(screen.getByText('Forgot your password?')); fill('a@example.test');
    fireEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/rate limit/);
  });
});

describe('SetNewPassword', () => {
  const type = (a: string, b: string) => { fireEvent.change(screen.getByLabelText('New password'), { target: { value: a } }); fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: b } }); };
  it('rejects a short password and a mismatch without calling the server', () => {
    render(<SetNewPassword />);
    type('abc', 'abc'); fireEvent.click(screen.getByText('Save new password'));
    expect(screen.getByRole('alert').textContent).toMatch(/at least 6/);
    type('longenough', 'different1'); fireEvent.click(screen.getByText('Save new password'));
    expect(screen.getByRole('alert').textContent).toMatch(/do not match/);
    expect(api.updatePassword).not.toHaveBeenCalled();
  });
  it('saves a valid new password', async () => {
    api.updatePassword.mockResolvedValue(undefined);
    render(<SetNewPassword />);
    type('brand-new-1', 'brand-new-1'); fireEvent.click(screen.getByText('Save new password'));
    await waitFor(() => expect(api.updatePassword).toHaveBeenCalledWith('brand-new-1'));
  });
  it('shows a server error and stays on the screen', async () => {
    api.updatePassword.mockRejectedValue(new Error('New password should be different from the old password.'));
    render(<SetNewPassword />);
    type('samepass1', 'samepass1'); fireEvent.click(screen.getByText('Save new password'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/should be different/);
  });
  it('lets the user skip, which leaves the flow', () => {
    render(<SetNewPassword />); fireEvent.click(screen.getByText('Skip for now'));
    expect(useAuthFlow.getState().recovery).toBe(false);
  });
});
