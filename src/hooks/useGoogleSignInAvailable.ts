import { useEffect, useState } from 'react';
import { isSupabaseConfigured, supabaseAnonKey, supabaseUrl } from '../services/supabaseClient';
import { isEmbeddedBrowser, isGoogleEnabled } from '../utils/googleSignIn';

/**
 * Whether to offer "Continue with Google": the provider is switched on in Supabase (asked of the public auth
 * settings, so switching it on or off needs no new release) and this browser is one Google will sign in from.
 */
export function useGoogleSignInAvailable(): boolean {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    if (!isSupabaseConfigured || isEmbeddedBrowser(navigator.userAgent)) return;
    let cancelled = false;
    fetch(`${supabaseUrl}/auth/v1/settings`, { headers: { apikey: supabaseAnonKey } })
      .then((res) => (res.ok ? res.json() : null))
      .then((settings) => {
        if (!cancelled) setAvailable(isGoogleEnabled(settings));
      })
      .catch(() => {
        /* offline or refused: the email code is still there */
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return available;
}
