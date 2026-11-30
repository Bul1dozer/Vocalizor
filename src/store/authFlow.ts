import { create } from 'zustand';
/** Not persisted. True while the user arrived from a password-reset email and must choose a new password. */
export const useAuthFlow = create<{ recovery: boolean; setRecovery: (v: boolean) => void }>((set) => ({ recovery: false, setRecovery: (recovery) => set({ recovery }) }));
