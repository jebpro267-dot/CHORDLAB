import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

import { backendUrl } from "./backend";

const TOKEN_KEY = "chordlab-user-token";
const ACCOUNT_KEY = "chordlab-user-account";
const OFFLINE_MODE_KEY = "chordlab-offline-mode";

// Remove legacy plaintext password keys written by pre-Phase-1 builds (never touches songs/audio).
const LEGACY_PASSWORD_KEYS = [
  "chordlab-saved-password",
  "chordlab_admin_password",
  "chordlab_admin_username",
];

export interface UserAccount {
  id: string;
  email: string;
  role: "user" | "admin";
  offline?: boolean;
}

interface AuthContextValue {
  account: UserAccount | null;
  ready: boolean;
  isOfflineGuest: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string) => Promise<void>;
  continueOffline: () => void;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function scrubLegacyPasswords() {
  try {
    for (const k of LEGACY_PASSWORD_KEYS) {
      localStorage.removeItem(k);
    }
  } catch {
    // ignore
  }
}

async function submitCredentials(path: string, email: string, password: string) {
  const response = await fetch(backendUrl(path), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const payload = (await response.json().catch(() => ({}))) as {
    token?: string;
    account?: UserAccount;
    detail?: string;
  };
  if (!response.ok || !payload.token || !payload.account) {
    throw new Error(payload.detail ?? "Could not sign in.");
  }
  localStorage.removeItem(OFFLINE_MODE_KEY);
  localStorage.setItem(TOKEN_KEY, payload.token);
  localStorage.setItem(ACCOUNT_KEY, JSON.stringify(payload.account));
  return payload.account;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [account, setAccount] = useState<UserAccount | null>(() => {
    scrubLegacyPasswords();
    try {
      const token = localStorage.getItem(TOKEN_KEY);
      if (token) {
        const cached = localStorage.getItem(ACCOUNT_KEY);
        return cached ? (JSON.parse(cached) as UserAccount) : null;
      }
      if (localStorage.getItem(OFFLINE_MODE_KEY) === "1") {
        return { id: "offline-local", email: "Offline Mode", role: "user", offline: true };
      }
      return null;
    } catch {
      return null;
    }
  });

  const [ready, setReady] = useState<boolean>(() => {
    try {
      const token = localStorage.getItem(TOKEN_KEY);
      const cached = localStorage.getItem(ACCOUNT_KEY);
      return !token || Boolean(cached);
    } catch {
      return true;
    }
  });

  useEffect(() => {
    scrubLegacyPasswords();
    let active = true;
    let token = "";
    try {
      token = localStorage.getItem(TOKEN_KEY) || "";
    } catch {
      token = "";
    }
    if (!token) {
      setReady(true);
      return;
    }

    const safetyTimer = setTimeout(() => {
      if (active) setReady(true);
    }, 1500);

    const controller = new AbortController();
    const abortTimer = setTimeout(() => controller.abort(), 3500);

    void fetch(backendUrl("/api/auth/me"), {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    })
      .then(async (response) => {
        if (response.status === 401) {
          localStorage.removeItem(TOKEN_KEY);
          localStorage.removeItem(ACCOUNT_KEY);
          if (active) {
            setAccount(null);
            setReady(true);
          }
          return;
        }
        if (response.ok) {
          const profile = (await response.json()) as UserAccount;
          localStorage.setItem(ACCOUNT_KEY, JSON.stringify(profile));
          if (active) {
            setAccount(profile);
            setReady(true);
          }
        }
      })
      .catch(() => {
        // Offline / server temporarily unreachable: keep cached library readable without losing data
      })
      .finally(() => {
        clearTimeout(safetyTimer);
        clearTimeout(abortTimer);
        if (active) setReady(true);
      });

    return () => {
      active = false;
      clearTimeout(safetyTimer);
      clearTimeout(abortTimer);
      controller.abort();
    };
  }, []);

  async function signIn(email: string, password: string) {
    const profile = await submitCredentials("/api/auth/login", email, password);
    setAccount(profile);
  }

  async function register(email: string, password: string) {
    const profile = await submitCredentials("/api/auth/register", email, password);
    setAccount(profile);
  }

  function continueOffline() {
    try {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(ACCOUNT_KEY);
      localStorage.setItem(OFFLINE_MODE_KEY, "1");
    } catch {
      // ignore
    }
    setAccount({ id: "offline-local", email: "Offline Mode", role: "user", offline: true });
  }

  async function signOut() {
    let token = "";
    try {
      token = localStorage.getItem(TOKEN_KEY) || "";
    } catch {
      token = "";
    }
    try {
      if (token) {
        await fetch(backendUrl("/api/auth/logout"), {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
        });
      }
    } catch {
      // Always clear local session even if server unreachable
    } finally {
      try {
        localStorage.removeItem(TOKEN_KEY);
        localStorage.removeItem(ACCOUNT_KEY);
        localStorage.removeItem(OFFLINE_MODE_KEY);
      } catch {
        // ignore
      }
      setAccount(null);
    }
  }

  return (
    <AuthContext.Provider
      value={{
        account,
        ready,
        isOfflineGuest: Boolean(account?.offline),
        signIn,
        register,
        continueOffline,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside AuthProvider");
  return context;
}
