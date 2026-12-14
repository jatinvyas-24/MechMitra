import { useCallback, useEffect, useMemo, useState } from 'react';
import { AuthContext } from './AuthContext';
import {
  apiRequest,
  loginAccount,
  logoutAccount,
  registerAccount,
  restoreSession,
} from './authApi';

export default function AuthProvider({ children }) {
  const [auth, setAuth] = useState({
    user: null,
    accessToken: null,
    isRestoring: true,
  });

  useEffect(() => {
    let isMounted = true;

    restoreSession()
      .then((result) => {
        if (isMounted) {
          setAuth({
            user: result.user,
            accessToken: result.accessToken,
            isRestoring: false,
          });
        }
      })
      .catch(() => {
        if (isMounted) {
          setAuth({ user: null, accessToken: null, isRestoring: false });
        }
      });

    return () => {
      isMounted = false;
    };
  }, []);

  const register = registerAccount;

  const login = useCallback(async (credentials, accountType) => {
    const result = await loginAccount(credentials, accountType);
    setAuth({
      user: result.user,
      accessToken: result.accessToken,
      isRestoring: false,
    });
    return result.user;
  }, []);

  const updateUser = useCallback((userUpdates) => {
    setAuth((current) => ({
      ...current,
      user: current.user ? { ...current.user, ...userUpdates } : current.user,
    }));
  }, []);

  const logout = useCallback(async () => {
    try {
      await logoutAccount();
    } finally {
      setAuth({ user: null, accessToken: null, isRestoring: false });
    }
  }, []);

  const authenticatedRequest = useCallback(async (path, options = {}) => {
    if (!auth.accessToken) {
      throw new Error('You must be signed in to make this request.');
    }

    const sendRequest = (accessToken) => apiRequest(path, {
      ...options,
      headers: {
        ...options.headers,
        Authorization: `Bearer ${accessToken}`,
      },
    });

    try {
      return await sendRequest(auth.accessToken);
    } catch (error) {
      if (error.status !== 401) throw error;

      let refreshedSession;
      try {
        refreshedSession = await restoreSession();
      } catch (refreshError) {
        setAuth({ user: null, accessToken: null, isRestoring: false });
        throw refreshError;
      }

      setAuth({
        user: refreshedSession.user,
        accessToken: refreshedSession.accessToken,
        isRestoring: false,
      });

      try {
        return await sendRequest(refreshedSession.accessToken);
      } catch (retryError) {
        if (retryError.status === 401) {
          setAuth({ user: null, accessToken: null, isRestoring: false });
        }
        throw retryError;
      }
    }
  }, [auth.accessToken]);

  const value = useMemo(
    () => ({ ...auth, register, login, logout, updateUser, authenticatedRequest }),
    [auth, register, login, logout, updateUser, authenticatedRequest],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
