import { beforeEach, expect, it, vi } from 'vitest';
import type { ToolContext } from '@lovable.dev/mcp-js';
const mocks = vi.hoisted(() => ({ eq: vi.fn(), abort: vi.fn() }));
vi.mock('./supabase', () => ({ supabaseForUser: () => ({ from: () => ({ select: () => ({ eq: mocks.eq }) }) }) }));
import { readOwnData } from './read-data';
beforeEach(() => { vi.clearAllMocks(); mocks.eq.mockReturnValue({ abortSignal: () => ({ maybeSingle: mocks.abort }) }); });
it('filtre exclusivement sur l’identité vérifiée du compte, même administrateur', async () => {
  mocks.abort.mockResolvedValue({ data: { data: { materials: [{ id: 'own', name: 'Maïs' }] } }, error: null });
  const ctx = { getUserId: () => 'owner-account', signal: new AbortController().signal } as unknown as ToolContext;
  expect((await readOwnData(ctx)).materials?.[0]?.id).toBe('own');
  expect(mocks.eq).toHaveBeenCalledWith('user_id', 'owner-account');
});
it('ne remplace pas un refus de lecture par une connexion anonyme', async () => {
  mocks.abort.mockResolvedValue({ data: null, error: { message: 'denied' } });
  await expect(readOwnData({ getUserId: () => 'owner-account', signal: new AbortController().signal } as unknown as ToolContext)).rejects.toThrow('Impossible de lire vos données');
  expect(mocks.eq).toHaveBeenCalledTimes(1);
});
