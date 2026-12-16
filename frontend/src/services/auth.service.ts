import { supabase, authStorage, USER_KEY } from '../supabase';
import type { User } from '../interfaces';

export interface SignUpData {
  email: string;
  password: string;
  name: string;
  phone: string;
}

export interface SignInData {
  email: string;
  password: string;
}

interface AuthResponse {
  token?: string;
  user?: User;
  error?: string;
}

async function postAuth(path: string, payload: unknown): Promise<{ body: AuthResponse; status: number; ok: boolean }> {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const body: AuthResponse = await response.json().catch(() => ({}));
  return { body, status: response.status, ok: response.ok };
}

export const authService = {
  /**
   * Registra un nuevo cliente contra la API (el servidor siempre asigna rol customer).
   */
  async signUp({ email, password, name, phone }: SignUpData): Promise<{ user: User | null; error: Error | null }> {
    try {
      const { body, ok } = await postAuth('/api/auth/register', { email, password, name, phone });
      if (!ok || !body.token || !body.user) {
        return { user: null, error: new Error(body.error || 'No se pudo crear la cuenta') };
      }
      authStorage.setSession(body.token, body.user);
      return { user: body.user, error: null };
    } catch (err) {
      console.error('SignUp error:', err);
      return { user: null, error: err as Error };
    }
  },

  /**
   * Crea un cliente desde el panel de administración sin reemplazar la sesión actual.
   */
  async createCustomer({ email, password, name, phone }: SignUpData): Promise<{ user: User | null; error: Error | null }> {
    const { data, error } = await supabase
      .from('users')
      .insert({ email, password, name, phone, role: 'customer' })
      .select()
      .single();

    if (error) {
      return { user: null, error };
    }
    return { user: data, error: null };
  },

  /**
   * Inicia sesión contra la API y guarda el token entregado por el servidor.
   */
  async signIn({ email, password }: SignInData): Promise<{ user: User | null; error: Error | null }> {
    try {
      const { body, ok } = await postAuth('/api/auth/login', { email, password });
      if (!ok || !body.token || !body.user) {
        return { user: null, error: new Error(body.error || 'Credenciales incorrectas') };
      }
      authStorage.setSession(body.token, body.user);
      return { user: body.user, error: null };
    } catch (err) {
      console.error('SignIn error:', err);
      return { user: null, error: err as Error };
    }
  },

  /**
   * Cierra sesión en el navegador.
   */
  async signOut(): Promise<{ error: Error | null }> {
    authStorage.clear();
    return { error: null };
  },

  /**
   * Obtiene el token de sesión actual.
   */
  getToken(): string | null {
    return authStorage.getToken();
  },

  /**
   * Devuelve la copia local del usuario (solo para mostrar, no para permisos).
   */
  getCurrentUser(): User | null {
    try {
      const stored = localStorage.getItem(USER_KEY);
      if (!stored) return null;
      return JSON.parse(stored);
    } catch {
      return null;
    }
  },

  /**
   * Valida la sesión con el servidor y devuelve el usuario y rol reales.
   */
  async getCurrentProfile(): Promise<User | null> {
    const token = authStorage.getToken();
    if (!token) return null;
    try {
      const response = await fetch('/api/auth/me', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (response.status === 401) {
        authStorage.clear();
        return null;
      }
      if (!response.ok) return null;
      const body = await response.json().catch(() => ({}));
      const user: User | null = body.user || null;
      if (!user) {
        authStorage.clear();
        return null;
      }
      try {
        localStorage.setItem(USER_KEY, JSON.stringify(user));
      } catch {
        // Almacenamiento no disponible
      }
      return user;
    } catch {
      return null;
    }
  },
};
