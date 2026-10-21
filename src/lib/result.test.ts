import { describe, it, expect } from 'vitest';
import { fromSupabaseError, fromThrown } from './result';

describe('fromSupabaseError', () => {
  it('treats fetch failures as retryable network errors', () => {
    const e = fromSupabaseError({ message: 'TypeError: Failed to fetch', code: '' }, 0);
    expect(e.kind).toBe('network');
    expect(e.retryable).toBe(true);
  });
  it('treats 5xx and 429 as retryable', () => {
    expect(fromSupabaseError({ message: 'x' }, 503).retryable).toBe(true);
    expect(fromSupabaseError({ message: 'x' }, 429).retryable).toBe(true);
  });
  it('classifies RLS / auth failures as permission and not auto-retryable', () => {
    const rls = fromSupabaseError({ message: 'new row violates row-level security policy', code: '42501' }, 403);
    expect(rls.kind).toBe('permission');
    expect(rls.retryable).toBe(false);
    expect(fromSupabaseError({ message: 'JWT expired', code: 'PGRST301' }, 401).kind).toBe('permission');
  });
  it('classifies constraint and schema errors as validation (not retryable)', () => {
    expect(fromSupabaseError({ message: 'violates check constraint', code: '23514' }, 400).kind).toBe('validation');
    expect(fromSupabaseError({ message: 'column missing', code: 'PGRST204' }, 400).retryable).toBe(false);
  });
  it('never exposes raw detail in the user message', () => {
    const e = fromSupabaseError({ message: 'secret table detail', code: '23514', details: 'Key (user_id)=(abc)' }, 400);
    expect(e.message).not.toContain('secret');
    expect(e.detail).toContain('secret');
  });
  it('maps thrown exceptions to retryable network errors', () => {
    expect(fromThrown(new Error('boom')).retryable).toBe(true);
  });
});
