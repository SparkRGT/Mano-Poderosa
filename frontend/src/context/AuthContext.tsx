import { createContext, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { User } from '../interfaces';
import { authService } from '../services';
import { AUTH_UNAUTHORIZED_EVENT } from '../supabase';

interface AuthContextType {
  profile: User | null;
  isLoading: boolean;
  isAdmin: boolean;
  signIn: (email: string, password: string) => Promise<{ error: Error | null }>;
  signUp: (email: string, password: string, name: string, phone: string) => Promise<{ error: Error | null }>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

interface AuthProviderProps {
  children: ReactNode;
}

export function AuthProvider({ children }: AuthProviderProps) {
  const [profile, setProfile] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const isAdmin = profile?.role === 'admin';

  // Inicializar - validar la sesión con el servidor (no confiar en localStorage)
  useEffect(() => {
    let active = true;

    const loadProfile = async () => {
      if (!authService.getToken()) {
        if (active) setIsLoading(false);
        return;
      }
      const user = await authService.getCurrentProfile();
      if (active) {
        setProfile(user);
        setIsLoading(false);
      }
    };

    loadProfile();
    return () => {
      active = false;
    };
  }, []);

  // Si la API responde 401, la sesión ya se limpió: cerrar sesión en la UI
  // para que las rutas protegidas redirijan al login.
  useEffect(() => {
    const handleUnauthorized = () => {
      setProfile(null);
    };
    window.addEventListener(AUTH_UNAUTHORIZED_EVENT, handleUnauthorized);
    return () => window.removeEventListener(AUTH_UNAUTHORIZED_EVENT, handleUnauthorized);
  }, []);

  const signIn = async (email: string, password: string) => {
    const { user, error } = await authService.signIn({ email, password });
    if (user) {
      setProfile(user);
    }
    return { error };
  };

  const signUp = async (email: string, password: string, name: string, phone: string) => {
    const { user, error } = await authService.signUp({ email, password, name, phone });
    if (user) {
      setProfile(user);
    }
    return { error };
  };

  const signOut = async () => {
    await authService.signOut();
    setProfile(null);
  };

  const refreshProfile = async () => {
    const user = await authService.getCurrentProfile();
    setProfile(user);
  };

  const value: AuthContextType = {
    profile,
    isLoading,
    isAdmin,
    signIn,
    signUp,
    signOut,
    refreshProfile,
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
