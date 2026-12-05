import React, { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';
import type { Session } from '@supabase/supabase-js';
import { getSupabase, isSupabaseConfigured } from '../services/supabaseClient';
import { UserProfile } from '../types';
import { INITIAL_USER } from '../data/mockData';
import { resizeToSquareJpeg } from '../utils/resizeImage';
import { applyProfileUpdate, restoreFields } from '../utils/profileUpdate';
import { friendlyAuthError } from '../utils/authErrors';
import { suggestedName } from '../utils/googleSignIn';
import { track, setAnalyticsUser } from '../services/analytics';

export type UpdateProfileResult = { ok: true } | { ok: false; error: string };

const GOOGLE_PENDING_KEY = 'cng_google_pending';

interface AuthResult {
  success: boolean;
  error?: string;
}

interface VerifyResult extends AuthResult {
  /** True when this session's profile has no name yet — i.e. first sign-in. Returned directly rather than read back off context state, which wouldn't have re-rendered yet by the time the caller's await resolves. */
  isNewDriver?: boolean;
}

interface AuthContextType {
  session: Session | null;
  isAuthenticated: boolean;
  isAuthLoading: boolean;
  driverProfile: UserProfile;
  /** True once the saved profile (and so its is_admin flag) has been read for the signed-in user. */
  isProfileLoaded: boolean;
  /** True once a session exists but the profile has no name yet — i.e. this is their first sign-in and they need the "complete your profile" step. */
  isNewDriver: boolean;
  /** Signed in and the saved profile has no phone number yet (a phone number is compulsory). */
  needsPhone: boolean;
  sendLoginCode: (email: string) => Promise<AuthResult>;
  /** Leaves for Google and comes back signed in. The same email keeps the same account. */
  signInWithGoogle: () => Promise<AuthResult>;
  /** The name the sign-in provider gave, to pre-fill a new driver's profile; '' when none. */
  providerName: string;
  verifyLoginCode: (email: string, code: string) => Promise<VerifyResult>;
  /** Password sign-in for the admin/manager dashboard only — see AdminAuthGate. */
  adminSignInWithPassword: (email: string, password: string) => Promise<AuthResult>;
  /** True once a password-recovery link has been opened — the app must show the "set a new password" screen before anything else, session or not. */
  isPasswordRecovery: boolean;
  updatePassword: (newPassword: string) => Promise<AuthResult>;
  /** Changes the profile on screen at once and saves only what changed; says whether the save worked, and puts the old values back if it did not. */
  updateProfile: (updater: Partial<UserProfile> | ((prev: UserProfile) => UserProfile)) => Promise<UpdateProfileResult>;
  /** Resize + upload an image to the `avatars` bucket and save its URL on the profile. */
  uploadAvatar: (file: File) => Promise<{ url?: string; error?: string }>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

function mapProfileRow(row: Record<string, unknown>, fallbackEmail: string): UserProfile {
  return {
    name: (row.name as string) || '',
    phone: (row.phone as string) || '',
    email: (row.email as string) || fallbackEmail,
    avatar: (row.avatar as string) || INITIAL_USER.avatar,
    vehicle: (row.vehicle as string) || '',
    cngKit: (row.cng_kit as string) || '',
    cngInstalledDate: (row.cng_installed_date as string) || '',
    monthlySavings: Number(row.monthly_savings || 0),
    reportsCount: Number(row.reports_count || 0),
    reputationScore: Number(row.reputation_score ?? 5.0),
    communityPoints: Number(row.community_points || 0),
    state: (row.state as string) || undefined,
    isAdmin: Boolean(row.is_admin),
  };
}

function toProfileRow(p: Partial<UserProfile>): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  if (p.name !== undefined) row.name = p.name;
  if (p.phone !== undefined) row.phone = p.phone;
  if (p.email !== undefined) row.email = p.email;
  if (p.avatar !== undefined) row.avatar = p.avatar;
  if (p.vehicle !== undefined) row.vehicle = p.vehicle;
  if (p.cngKit !== undefined) row.cng_kit = p.cngKit;
  if (p.cngInstalledDate !== undefined) row.cng_installed_date = p.cngInstalledDate;
  if (p.monthlySavings !== undefined) row.monthly_savings = p.monthlySavings;
  if (p.reportsCount !== undefined) row.reports_count = p.reportsCount;
  if (p.reputationScore !== undefined) row.reputation_score = p.reputationScore;
  if (p.communityPoints !== undefined) row.community_points = p.communityPoints;
  if (p.state !== undefined) row.state = p.state;
  return row;
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [session, setSession] = useState<Session | null>(null);
  const [isAuthLoading, setIsAuthLoading] = useState(true);
  const [driverProfile, setDriverProfile] = useState<UserProfile>(INITIAL_USER);
  const [isNewDriver, setIsNewDriver] = useState(false);
  // True only once the profile row was really read from the server, so a slow or failed
  // load can never make an existing driver look like they are missing a phone number.
  const [isProfileLoaded, setIsProfileLoaded] = useState(false);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(false);

  useEffect(() => {
    setAnalyticsUser(session?.user.id ?? null);
  }, [session]);

  const loadProfile = useCallback(async (userId: string, fallbackEmail: string): Promise<boolean> => {
    const supabase = await getSupabase();
    if (!supabase) return false;
    // The profile and the community manager role are read together, so the role adds no extra wait.
    const [{ data, error }, roleResult] = await Promise.all([
      supabase.from('profiles').select('*').eq('id', userId).single(),
      // The role lives in its own table, readable only for the person's own row. A failure (no table yet,
      // offline) simply means the person is not shown the post card.
      Promise.resolve(supabase.from('community_managers').select('user_id').eq('user_id', userId).maybeSingle()).catch(() => null),
    ]);
    if (error || !data) {
      // The DB trigger (handle_new_auth_user) creates this row on sign-up;
      // if it hasn't landed yet (rare race on the very first verify), treat
      // as a brand-new driver rather than surfacing an error.
      setDriverProfile({ ...INITIAL_USER, name: '', reportsCount: 0, communityPoints: 0, email: fallbackEmail });
      setIsNewDriver(true);
      // No profile row means no admin flag either, so the profile counts as read.
      setIsProfileLoaded(true);
      return true;
    }
    const isCommunityManager = Boolean(roleResult?.data);
    setDriverProfile({ ...mapProfileRow(data, fallbackEmail), isCommunityManager });
    setIsProfileLoaded(true);
    const isNew = !data.name;
    setIsNewDriver(isNew);
    return isNew;
  }, []);

  useEffect(() => {
    if (!isSupabaseConfigured) {
      setIsAuthLoading(false);
      return;
    }

    // The Supabase client is a separate ~200 KB chunk, fetched here (after the app
    // shell has painted) rather than in the startup bundle.
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;

    getSupabase().then((supabase) => {
      if (cancelled) return;
      if (!supabase) {
        setIsAuthLoading(false);
        return;
      }

      supabase.auth.getSession().then(({ data }) => {
        if (cancelled) return;
        setSession(data.session);
        if (data.session) {
          loadProfile(data.session.user.id, data.session.user.email || '');
          // Back from Google: count the sign-in once.
          try {
            if (sessionStorage.getItem(GOOGLE_PENDING_KEY)) {
              sessionStorage.removeItem(GOOGLE_PENDING_KEY);
              track('login_verified', { method: 'google' });
            }
          } catch {
            /* storage blocked */
          }
        }
        setIsAuthLoading(false);
      });

      const { data: listener } = supabase.auth.onAuthStateChange((_event, newSession) => {
        // A password-recovery link lands here as a normal sign-in (Supabase
        // exchanges the emailed token for a real session) — without this
        // check, the app would just drop the user straight into the driver
        // home screen or admin dashboard with no way to actually set a new
        // password, which is the whole reason they clicked the link.
        if (_event === 'PASSWORD_RECOVERY') setIsPasswordRecovery(true);
        setSession(newSession);
        if (newSession) {
          loadProfile(newSession.user.id, newSession.user.email || '');
        } else {
          setDriverProfile(INITIAL_USER);
          setIsNewDriver(false);
          setIsProfileLoaded(false);
        }
      });
      unsubscribe = () => listener.subscription.unsubscribe();
    });

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [loadProfile]);

  /**
   * Sends a numeric email OTP via Supabase Auth (shouldCreateUser: true means
   * this single call handles both sign-up and sign-in — Supabase creates the
   * auth.users row on first verify if it doesn't already exist). Requires
   * custom SMTP configured in the Supabase dashboard (Resend) and the
   * "Magic Link" email template edited to include {{ .Token }} — see
   * README/setup notes. Without that, Supabase's default shared sender is
   * rate-limited to a handful of emails/hour and sends a link, not a code.
   * OTP length is a Supabase project setting (6-10 digits, 6 by default) —
   * the sign-in UI doesn't assume a fixed length, so this works either way.
   */
  const sendLoginCode = useCallback(async (email: string): Promise<AuthResult> => {
    const supabase = await getSupabase();
    if (!supabase) return { success: false, error: 'Backend not configured.' };
    const { error } = await supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: true } });
    if (error) return { success: false, error: friendlyAuthError(error) };
    track('login_code_requested');
    return { success: true };
  }, []);

  const signInWithGoogle = useCallback(async (): Promise<AuthResult> => {
    const supabase = await getSupabase();
    if (!supabase) return { success: false, error: 'Backend not configured.' };
    track('login_google_started');
    try {
      sessionStorage.setItem(GOOGLE_PENDING_KEY, '1');
    } catch {
      /* storage blocked: only the sign-in count is affected */
    }
    const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: `${window.location.origin}/` } });
    if (error) return { success: false, error: friendlyAuthError(error) };
    return { success: true };
  }, []);

  const verifyLoginCode = useCallback(async (email: string, code: string): Promise<VerifyResult> => {
    const supabase = await getSupabase();
    if (!supabase) return { success: false, error: 'Backend not configured.' };
    const { data, error } = await supabase.auth.verifyOtp({ email, token: code, type: 'email' });
    if (error || !data.session) {
      return { success: false, error: friendlyAuthError(error, 'Invalid or expired code.') };
    }
    setSession(data.session);
    const isNewDriver = await loadProfile(data.session.user.id, data.session.user.email || '');
    track('login_verified', { new_driver: isNewDriver });
    return { success: true, isNewDriver };
  }, [loadProfile]);

  /**
   * Password sign-in used only by the admin/manager dashboard gate — a
   * deliberate exception to the driver app's passwordless email-OTP flow,
   * so admins who sign in often aren't stuck waiting on an email round-trip
   * each time. Requires a password already set for that Supabase Auth user
   * (Supabase dashboard: Authentication > Users > select the user > reset
   * password) — signInWithOtp never sets one, so a driver-only account can't
   * use this until a password is set for it.
   */
  const adminSignInWithPassword = useCallback(async (email: string, password: string): Promise<AuthResult> => {
    const supabase = await getSupabase();
    if (!supabase) return { success: false, error: 'Backend not configured.' };
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error || !data.session) {
      return { success: false, error: friendlyAuthError(error, 'Invalid email or password.') };
    }
    setSession(data.session);
    await loadProfile(data.session.user.id, data.session.user.email || '');
    track('admin_login_verified');
    return { success: true };
  }, [loadProfile]);

  const updatePassword = useCallback(async (newPassword: string): Promise<AuthResult> => {
    const supabase = await getSupabase();
    if (!supabase) return { success: false, error: 'Backend not configured.' };
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) return { success: false, error: friendlyAuthError(error) };
    setIsPasswordRecovery(false);
    return { success: true };
  }, []);

  // The latest profile, kept in step with every change so two saves in a row each start from the last one.
  const profileRef = useRef<UserProfile>(driverProfile);
  useEffect(() => {
    profileRef.current = driverProfile;
  }, [driverProfile]);

  const updateProfile = useCallback(
    async (updater: Partial<UserProfile> | ((prev: UserProfile) => UserProfile)): Promise<UpdateProfileResult> => {
      if (!session) return { ok: false, error: 'You need to be signed in.' };
      const supabase = await getSupabase();
      if (!supabase) return { ok: false, error: 'No connection to the server.' };

      const before = profileRef.current;
      const { next, changes } = applyProfileUpdate(before, updater);
      if (Object.keys(changes).length === 0) return { ok: true };

      profileRef.current = next;
      setDriverProfile(next);
      if (next.name) setIsNewDriver(false);
      // Only the changed fields are sent, so a stale or not-yet-loaded name, phone or counter is never written
      // back over the server's. upsert, not update: a session created before handle_new_auth_user existed (or
      // any other reason the trigger's row is missing) would otherwise silently no-op here: an UPDATE
      // matches zero rows and reports no error, so the profile would look saved locally but never persist.
      const { error } = await supabase.from('profiles').upsert({ id: session.user.id, ...toProfileRow(changes) });
      if (error) {
        console.error('Failed to persist profile update:', error.message);
        profileRef.current = restoreFields(profileRef.current, before, changes);
        setDriverProfile(profileRef.current);
        return { ok: false, error: error.message };
      }
      return { ok: true };
    },
    [session]
  );

  const uploadAvatar = useCallback(
    async (file: File): Promise<{ url?: string; error?: string }> => {
      if (!session) return { error: 'You need to be signed in.' };
      const supabase = await getSupabase();
      if (!supabase) return { error: 'You need to be signed in.' };
      if (!file.type.startsWith('image/')) return { error: 'Please choose an image file.' };

      let blob: Blob;
      try {
        blob = await resizeToSquareJpeg(file);
      } catch (e) {
        return { error: e instanceof Error ? e.message : 'Could not process that image.' };
      }

      // One file per user, always overwritten; a cache-busting query param on the
      // saved URL forces the <img> and any CDN to refetch after a change.
      const objectPath = `${session.user.id}/avatar.jpg`;
      const { error: upErr } = await supabase.storage
        .from('avatars')
        .upload(objectPath, blob, { contentType: 'image/jpeg', upsert: true });
      if (upErr) {
        const msg = /bucket.*not found/i.test(upErr.message)
          ? 'Avatar storage isn’t set up yet (run supabase/avatars-bucket.sql).'
          : upErr.message;
        return { error: msg };
      }

      const { data } = supabase.storage.from('avatars').getPublicUrl(objectPath);
      const url = `${data.publicUrl}?v=${Date.now()}`;
      await updateProfile({ avatar: url });
      return { url };
    },
    [session, updateProfile]
  );

  const signOut = useCallback(async () => {
    const supabase = await getSupabase();
    if (supabase) await supabase.auth.signOut();
    setSession(null);
    setDriverProfile(INITIAL_USER);
    setIsNewDriver(false);
    setIsProfileLoaded(false);
    setIsPasswordRecovery(false);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        session,
        isAuthenticated: Boolean(session),
        isAuthLoading,
        driverProfile,
        isProfileLoaded,
        isNewDriver,
        needsPhone: Boolean(session) && isProfileLoaded && !driverProfile.phone.trim(),
        sendLoginCode,
        signInWithGoogle,
        providerName: suggestedName(session?.user.user_metadata),
        verifyLoginCode,
        adminSignInWithPassword,
        isPasswordRecovery,
        updatePassword,
        updateProfile,
        uploadAvatar,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
