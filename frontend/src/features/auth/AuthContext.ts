import { createContext, useContext } from 'react'
import type { AuthMode } from '../../lib/auth'

export type AuthState = { mode: AuthMode; signOut: () => Promise<void> }
// Without a provider (tests, local development) the app behaves as local mode.
export const AuthContext = createContext<AuthState>({
  mode: 'local',
  signOut: async () => {},
})
export const useAuth = () => useContext(AuthContext)
