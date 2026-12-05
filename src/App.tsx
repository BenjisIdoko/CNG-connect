import { ShareAppSheet } from './components/ShareAppSheet';
import { captureReferralFromUrl, clearPendingReferral, getPendingReferral } from './utils/referral';
import { shareApp, shareAppToast } from './utils/shareApp';
import { FEATURES } from './config/features';
import React, { useState, useEffect, useMemo, useCallback, useRef, Suspense } from 'react';
import { Entrance, resolveEntrance, retiredEntranceRedirect } from './utils/adminRoutes';
import { safeLazy } from './utils/safeLazy';
import {
  GasStation,
  CommunityPost,
  DriverReport,
  StationStatus,
} from './types';
import {
  INITIAL_STATIONS,
  INITIAL_POSTS,
  loadConversionCenters,
} from './data/mockData';
import { ConversionCenter } from './types';
import { Header } from './components/Header';
import { BottomNav } from './components/BottomNav';
import { Sidebar } from './components/common/Sidebar';
import { MapScreen, GpsStatus } from './components/MapScreen';
import { OnboardingScreen } from './components/OnboardingScreen';
import { ProximityAlertBanner } from './components/ProximityAlertBanner';
import { SignUpScreen } from './components/SignUpScreen';
import { SplashScreen, shouldShowSplash } from './components/SplashScreen';
import { PwaUpdateToast } from './components/PwaUpdateToast';
import { InstallPrompt } from './components/InstallPrompt';
import { PasswordResetScreen } from './components/PasswordResetScreen';
import { useAuth } from './context/AuthContext';

// Code-split secondary screens & modals with React.lazy
const StationDetailScreen = safeLazy(() => import('./components/StationDetailScreen'), (m) => m.StationDetailScreen);
const CommunityScreen = safeLazy(() => import('./components/CommunityScreen'), (m) => m.CommunityScreen);
const ConversionCentersScreen = safeLazy(() => import('./components/ConversionCentersScreen'), (m) => m.ConversionCentersScreen);
const BookConversionModal = safeLazy(() => import('./components/BookConversionModal'), (m) => m.BookConversionModal);
const DiscussionScreen = safeLazy(() => import('./components/DiscussionScreen'), (m) => m.DiscussionScreen);
const ChatScreen = safeLazy(() => import('./components/ChatScreen'), (m) => m.ChatScreen);
const ProfileScreen = safeLazy(() => import('./components/ProfileScreen'), (m) => m.ProfileScreen);
const ReportStatusModal = safeLazy(() => import('./components/ReportStatusModal'), (m) => m.ReportStatusModal);
const CreatePostModal = safeLazy(() => import('./components/CreatePostModal'), (m) => m.CreatePostModal);
const LiveNavigationModal = safeLazy(() => import('./components/LiveNavigationModal'), (m) => m.LiveNavigationModal);
const CngRoiCalculatorModal = safeLazy(() => import('./components/CngRoiCalculatorModal'), (m) => m.CngRoiCalculatorModal);
import {
  isStationStale,
  isStationOnCooldown,
  setStationCooldown,
  isSameState,
  findArrivalStation,
} from './utils/proximityAlertEngine';
import { alertState, withDistancesFrom } from './utils/stationArea';
import {
  detectStatusTransition,
  checkShouldNotifyDriver,
  sendStationPushAlert,
} from './utils/pushNotificationEngine';
import { getDriverTier, DriverTier } from './utils/reputationEngine';
import { ReputationLevelModal } from './components/ReputationLevelModal';
import { apiService } from './services/apiService';
import { ScreenSkeleton } from './components/common/Skeleton';
import { PullToRefresh } from './components/common/PullToRefresh';
import { formatRelativeTime, isIsoTimestamp } from './utils/timeUtils';
import { SuccessBurst } from './components/common/SuccessBurst';
import { haptic } from './utils/haptics';
import { track } from './services/analytics';
import { getSupabase } from './services/supabaseClient';
import type { RpcClient } from './services/rpcClient';
import {
  detectPushSupport,
  getThisDeviceSubscription,
  markPushPromptSeen,
  sendTestAlert,
  shouldAskForAlerts,
  subscribeThisDevice,
  syncThisDevice,
  unsubscribeThisDevice,
  wasPushPromptSeen,
} from './services/pushService';
import { PushAlertPrompt } from './components/PushAlertPrompt';
import { takeDueFollowUp } from './utils/followUp';
import { carryPhotos } from './utils/stationPhotos';
import { readOAuthError } from './utils/googleSignIn';
import { reportRejectionMessage } from './utils/reportRejection';
import { isAtStation, stationsToPing, PRESENCE_TTL_MINUTES, type PingPosition } from './utils/geofencePresence';
import { reportProofProblem } from './utils/reportProof';
import { useBackLayer } from './utils/backLayer';
import { Icon } from './components/common/Icon';

type ToastTone = 'bell' | 'warn' | 'ok' | 'alert' | 'pin' | 'wait';
const TOAST_ICONS: Record<ToastTone, string> = { bell: 'notifications_active', warn: 'warning', ok: 'check_circle', alert: 'error', pin: 'location_on', wait: 'schedule' };
const TOAST_COLORS: Record<ToastTone, string> = {
  bell: 'text-status-amber',
  warn: 'text-status-amber',
  ok: 'text-emerald-400',
  alert: 'text-status-red',
  pin: 'text-emerald-400',
  wait: 'text-white/70',
};

const AdminScreen = safeLazy(() => import('./components/admin/AdminScreen'), (m) => m.AdminScreen);

export const App: React.FC = () => {
  // One hidden entrance: /admin (the super admin's dashboard). The old ?admin=1 / ?moderation=1 links still
  // land on it and the address bar is swapped to the new path. Who may use it is enforced by the database.
  const [entrance] = useState<Entrance | null>(() => {
    try {
      // The retired station manager page: show the plain app address instead (a cached app never hits the redirect).
      const retired = retiredEntranceRedirect(window.location.pathname, window.location.search);
      if (retired) window.history.replaceState({}, '', retired);
      const resolved = resolveEntrance(window.location.pathname, window.location.search);
      if (resolved.canonicalPath) window.history.replaceState({}, '', resolved.canonicalPath);
      return resolved.entrance;
    } catch {
      return null;
    }
  });

  // Animated Splash Screen State
  const [showSplash, setShowSplash] = useState(shouldShowSplash);

  // Navigation State
  const [activeTab, setActiveTab] = useState<'map' | 'conversions' | 'community' | 'profile'>('map');
  const [selectedBookingCenter, setSelectedBookingCenter] = useState<ConversionCenter | null>(null);

  // Sub-screens state
  const [activeDetailStation, setActiveDetailStation] = useState<GasStation | null>(null);
  const [activeDiscussionPost, setActiveDiscussionPost] = useState<CommunityPost | null>(null);
  const [activeChatPost, setActiveChatPost] = useState<CommunityPost | null>(null);
  const [navigatingStation, setNavigatingStation] = useState<GasStation | null>(null);

  // Modals & Overlays
  const [isReportModalOpen, setIsReportModalOpen] = useState(false);
  const [reportingStation, setReportingStation] = useState<GasStation | null>(null);
  // The status a one-tap prompt chose, so the report sheet opens on it.
  const [reportInitialStatus, setReportInitialStatus] = useState<StationStatus | undefined>(undefined);
  const [isCreatePostOpen, setIsCreatePostOpen] = useState(false);
  const [isRoiModalOpen, setIsRoiModalOpen] = useState(false);
  const [unlockedTierModal, setUnlockedTierModal] = useState<DriverTier | null>(null);
  const [proximityAlertStation, setProximityAlertStation] = useState<GasStation | null>(null);
  const [proximityVariant, setProximityVariant] = useState<'arrival' | 'followup'>('arrival');
  const [globalToast, setGlobalToast] = useState<{ msg: string; tone?: ToastTone } | null>(null);
  const [gpsStatus, setGpsStatus] = useState<GpsStatus>('unavailable');

  // Auth-Gated Onboarding & Registration State. Real identity (session +
  // profile) lives in AuthContext, backed by Supabase Auth email-OTP —
  // App.tsx only tracks which auth screen (if any) is currently showing.
  const { isAuthenticated, isAuthLoading, isPasswordRecovery, driverProfile, needsPhone, updateProfile, uploadAvatar, signOut } = useAuth();
  const [authMode, setAuthMode] = useState<'onboarding' | 'signup' | null>(null);
  // Read once, before the sign-in client tidies the address.
  const [oauthError] = useState(() => readOAuthError(window.location.href));

  // Once the initial session check resolves, a guest (no session) sees the
  // onboarding screen; an already-signed-in driver goes straight into the
  // app. This must fire exactly once — depending on `authMode` here would
  // re-trigger every time it returns to null, fighting "Explore as Guest"
  // (which sets authMode back to null) by immediately reopening onboarding.
  // A phone number is compulsory: a signed-in driver without one is taken to the
  // profile step and can't dismiss it (this also re-opens it if they back out).
  useEffect(() => {
    if (needsPhone && authMode !== 'signup') setAuthMode('signup');
  }, [needsPhone, authMode]);

  // Referral promo: remember ?ref=CODE from the link a friend shared, then claim it once the
  // new driver has finished signing up (name + phone saved). Old accounts are turned down by the server.
  useEffect(() => {
    if (FEATURES.ENABLE_REFERRALS) captureReferralFromUrl();
  }, []);
  const referralClaimStarted = useRef(false);
  useEffect(() => {
    if (!FEATURES.ENABLE_REFERRALS) return;
    if (referralClaimStarted.current) return;
    if (!isAuthenticated || needsPhone || !driverProfile.name.trim()) return;
    const code = getPendingReferral();
    if (!code) return;
    referralClaimStarted.current = true;
    void apiService.claimReferral(code).then((result) => {
      if (result !== 'error') clearPendingReferral();
      else referralClaimStarted.current = false;
      track('referral_claimed', { result });
      if (result === 'ok') showToast('You joined through a friend’s link. File your first station report so they earn airtime!');
      else if (result === 'invalid') showToast('That invite code wasn’t recognised.');
    });
  }, [isAuthenticated, needsPhone, driverProfile.name]);

  const hasAutoPromptedOnboarding = useRef(false);
  useEffect(() => {
    if (isAuthLoading || hasAutoPromptedOnboarding.current) return;
    hasAutoPromptedOnboarding.current = true;
    // Back from a failed Google sign-in: open the sign-in screen, which says so, not the welcome slides.
    if (!isAuthenticated) setAuthMode(oauthError ? 'signup' : 'onboarding');
  }, [isAuthLoading, isAuthenticated, oauthError]);

  // Offline / Network Online Status Detector
  const [isOnline, setIsOnline] = useState<boolean>(navigator.onLine);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      showToast('Back online');
      apiService.fetchStations().then((data) => {
        if (data.length > 0) setStations(data);
      });
    };
    const handleOffline = () => {
      setIsOnline(false);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Data Store connected to Supabase API Service (with offline fallback)
  const [stations, setStations] = useState<GasStation[]>(INITIAL_STATIONS);
  // The position watcher outlives renders; it reads the newest list from here.
  const stationsRef = useRef(stations);
  stationsRef.current = stations;
  const [selectedStation, setSelectedStation] = useState<GasStation>(INITIAL_STATIONS[0]);
  const [posts, setPosts] = useState<CommunityPost[]>(INITIAL_POSTS);

  // Favorite Stations Persistence
  const [favoriteStationIds, setFavoriteStationIds] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('gasfinder_favorite_stations');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  // Real push alerts: whether this phone is registered, and the one-time "get an alert?" question.
  const [isPushSubscribed, setIsPushSubscribed] = useState(false);
  const [showPushPrompt, setShowPushPrompt] = useState(false);
  const [isPushBusy, setIsPushBusy] = useState(false);

  const toggleFavoriteStation = useCallback(
    (stationId: string) => {
      const adding = !favoriteStationIds.includes(stationId);
      const updated = adding ? [...favoriteStationIds, stationId] : favoriteStationIds.filter((id) => id !== stationId);
      setFavoriteStationIds(updated);
      try {
        localStorage.setItem('gasfinder_favorite_stations', JSON.stringify(updated));
      } catch {
        /* storage unavailable or quota exceeded — favourites stay in memory */
      }
      // Right after a favourite is added is the moment to offer alerts, once.
      if (
        shouldAskForAlerts({
          added: adding,
          isAuthenticated,
          supported: detectPushSupport().supported,
          alreadyOn: isPushSubscribed,
          alreadyAsked: wasPushPromptSeen(),
        })
      ) {
        markPushPromptSeen();
        setShowPushPrompt(true);
      }
    },
    [favoriteStationIds, isAuthenticated, isPushSubscribed],
  );

  // Alias so the many existing `userProfile.*` reads below don't all need
  // renaming — writes go through `updateProfile` (from useAuth), not a
  // local setter, since the profile now lives in Supabase.
  const userProfile = driverProfile;

  const [userCoords, setUserCoords] = useState<{ lat: number; lng: number } | null>(() => {
    try {
      const saved = localStorage.getItem('gasfinder_user_coords');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });

  // This visit's fix only. userCoords may be last visit's, from another city, so the
  // default station list follows this one and uses the home state until it arrives.
  const [liveCoords, setLiveCoords] = useState<{ lat: number; lng: number } | null>(null);

  // The state push and in-app alerts cover: where the driver last was, else their home state.
  const alertArea = useMemo(
    () => alertState(stations, userCoords, userProfile.state),
    [stations, userCoords, userProfile.state],
  );

  // Push notification permission state & toggle handler
  const [isPushGranted, setIsPushGranted] = useState<boolean>(() => {
    return typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted';
  });

  // Registers this phone for real alerts (permission, push service, database). Returns whether it worked.
  const enablePushAlerts = useCallback(async (): Promise<boolean> => {
    if (!isAuthenticated) {
      showToast('Sign in to get gas alerts.');
      setAuthMode('signup');
      return false;
    }
    const supabase = await getSupabase();
    if (!supabase) {
      showToast('Alerts need an internet connection.', 'warn');
      return false;
    }
    setIsPushBusy(true);
    const result = await subscribeThisDevice({
      client: supabase as unknown as RpcClient,
      state: alertArea,
      favorites: favoriteStationIds,
    });
    setIsPushBusy(false);
    if (result.ok) {
      setIsPushSubscribed(true);
      setIsPushGranted(true);
      showToast('Alerts on for your area and favourites.', 'bell');
      return true;
    }
    showToast(result.error, 'warn');
    return false;
  }, [isAuthenticated, alertArea, favoriteStationIds]);

  // Switching off: remove this phone from the database and the push service.
  const disablePushAlerts = useCallback(async () => {
    setIsPushBusy(true);
    const supabase = await getSupabase();
    if (supabase) await unsubscribeThisDevice(supabase as unknown as RpcClient);
    setIsPushBusy(false);
    setIsPushSubscribed(false);
    setIsPushGranted(false);
    showToast('Alerts off on this phone.');
  }, []);

  // "Send a test alert": asks the server to push one to this phone, and says what happened.
  const [isSendingTestAlert, setIsSendingTestAlert] = useState(false);
  const handleSendTestAlert = useCallback(async () => {
    if (isSendingTestAlert) return;
    setIsSendingTestAlert(true);
    try {
      const supabase = await getSupabase();
      const { data } = supabase ? await supabase.auth.getSession() : { data: { session: null } };
      const subscription = await getThisDeviceSubscription();
      const result = await sendTestAlert({ accessToken: data.session?.access_token ?? '', endpoint: subscription?.endpoint });
      showToast(result.message, result.ok ? 'bell' : 'warn');
    } catch {
      showToast('Could not send the test alert. Try again.', 'warn');
    } finally {
      // Always give the button back, even if loading the sign-in or the phone's registration failed.
      setIsSendingTestAlert(false);
    }
  }, [isSendingTestAlert]);

  // Is this phone already registered (from an earlier visit)?
  useEffect(() => {
    let cancelled = false;
    void getThisDeviceSubscription().then((subscription) => {
      if (cancelled || !subscription) return;
      setIsPushSubscribed(true);
      setIsPushGranted(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Keep the alert area and favourites in step with the app, and move a registered phone to whoever is
  // signed in. Waits a moment so a few quick taps send one update.
  useEffect(() => {
    if (!isAuthenticated || !isPushSubscribed) return;
    const timer = setTimeout(() => {
      void getSupabase().then((supabase) => {
        if (supabase) void syncThisDevice({ client: supabase as unknown as RpcClient, state: alertArea, favorites: favoriteStationIds });
      });
    }, 1500);
    return () => clearTimeout(timer);
  }, [isAuthenticated, isPushSubscribed, alertArea, favoriteStationIds]);

  // The list as the Map and Community show it: distances measured from the driver, also
  // after a refresh has replaced it with the stored values.
  const placedStations = useMemo(() => withDistancesFrom(stations, userCoords), [stations, userCoords]);
  // The open station page too: a refresh hands it the stored values again.
  const detailStation = useMemo(
    () => (activeDetailStation ? withDistancesFrom([activeDetailStation], userCoords)[0] : null),
    [activeDetailStation, userCoords],
  );

  // Previous Station Status Map Ref for push notification transitions
  const prevStationStatusMapRef = useRef<Map<string, StationStatus>>(new Map());

  // Stations whose status just changed pulse briefly on the map/list so a live
  // update is noticeable. Cleared automatically.
  const [flashIds, setFlashIds] = useState<Set<string>>(new Set());
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flashStations = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    setFlashIds((prev) => new Set([...prev, ...ids]));
    if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
    flashTimerRef.current = setTimeout(() => setFlashIds(new Set()), 2600);
  }, []);
  // "Report sent" confirmation after a driver submits.
  const [burst, setBurst] = useState<{ status: StationStatus; key: number } | null>(null);

  // Helper function to update stations and evaluate status transition push alerts
  const updateStationsWithAlerts = useCallback((newStations: GasStation[]) => {
    const changed: string[] = [];
    newStations.forEach((st) => {
      const prevStatus = prevStationStatusMapRef.current.get(st.id);
      if (prevStatus && prevStatus !== st.status) changed.push(st.id);
      if (prevStatus && prevStatus !== st.status) {
        const transition = detectStatusTransition(prevStatus, st.status);
        if (transition) {
          const evalResult = checkShouldNotifyDriver(st, { ...userProfile, state: alertArea }, userCoords, favoriteStationIds);
          if (evalResult.notify) {
            sendStationPushAlert(st, transition, evalResult.distanceKm);
            if (transition === 'recovered') {
              showToast(`${st.name} is back at full stock`, 'ok');
            } else {
              showToast(`${st.name} is out of gas`, 'alert');
            }
          }
        }
      }
      prevStationStatusMapRef.current.set(st.id, st.status);
    });
    setStations(newStations);
    flashStations(changed);
  }, [userProfile, alertArea, userCoords, favoriteStationIds, flashStations]);

  // Load backend data from API Service on mount
  const [liveStationsSettled, setLiveStationsSettled] = useState(false);
  useEffect(() => {
    let isMounted = true;
    apiService.fetchStations().then((data) => {
      if (isMounted && data.length > 0) {
        data.forEach((st) => prevStationStatusMapRef.current.set(st.id, st.status));
        setStations(data);
        setSelectedStation(data[0]);
      }
      if (isMounted) setLiveStationsSettled(true);
      // Posts (Community tab) load after the station list so they don't compete for bandwidth.
      const mountUserKey = userProfile.email || userProfile.phone || 'default_driver';
      apiService.fetchPosts(mountUserKey).then((posts) => {
        if (isMounted && posts.length > 0) {
          setPosts(posts);
        }
      });
    });

    return () => {
      isMounted = false;
    };
  }, []);

  // Keep live data fresh while the app is open: without this the station list,
  // statuses and posts only load once at launch, so a driver sitting on the app
  // (or coming back to an installed PWA) never sees other drivers' reports.
  const refreshLiveRef = useRef<() => Promise<unknown>>(() => Promise.resolve());
  const lastLiveRefreshRef = useRef(0);
  refreshLiveRef.current = () => {
    if (!navigator.onLine) return Promise.resolve();
    lastLiveRefreshRef.current = Date.now();
    const stationsP = apiService.fetchStations().then((fresh) => {
      if (fresh.length === 0) return;
      // The list carries no pictures; keep the ones this phone already has (a report just made here).
      const data = carryPhotos(activeDetailStation ? [...stations, activeDetailStation] : stations, fresh);
      updateStationsWithAlerts(data);
      const byId = new Map(data.map((st) => [st.id, st]));
      setSelectedStation((prev) => byId.get(prev.id) ?? prev);
      setActiveDetailStation((prev) => (prev ? byId.get(prev.id) ?? prev : prev));
    });
    const key = userProfile.email || userProfile.phone || 'default_driver';
    const postsP = apiService.fetchPosts(key).then((data) => {
      if (data.length > 0) setPosts(data);
    });
    return Promise.all([stationsP, postsP]);
  };
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastLiveRefreshRef.current > 60_000) {
        refreshLiveRef.current();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') refreshLiveRef.current();
    }, 3 * 60_000);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      clearInterval(timer);
    };
  }, []);

  // Deep link: open a station's detail view when arriving via ?stationId= / ?station=
  // (e.g. a tapped push notification or a shared station link). Runs once a match loads.
  //
  // Waits for the initial live-stations fetch to settle before matching: `stations`
  // starts out as the bundled offline seed data, and matching against that first
  // would permanently lock the deep-linked station onto stale seed data (wrong
  // images/pin/etc.) even after the live fetch resolves moments later — this ref
  // never re-fires once deepLinkHandledRef is set, so there'd be no second chance.
  const deepLinkHandledRef = useRef(false);
  useEffect(() => {
    if (deepLinkHandledRef.current) return;
    const params = new URLSearchParams(window.location.search);
    const deepLinkId = params.get('stationId') || params.get('station');
    if (!deepLinkId) {
      deepLinkHandledRef.current = true;
      return;
    }
    if (!liveStationsSettled) return;
    const match = stations.find((s) => s.id === deepLinkId);
    if (!match) return;

    deepLinkHandledRef.current = true;
    setActiveDetailStation(match);
    setSelectedStation(match);

    // Strip the param so a refresh doesn't reopen the sheet.
    params.delete('stationId');
    params.delete('station');
    const qs = params.toString();
    window.history.replaceState({}, '', `${window.location.pathname}${qs ? `?${qs}` : ''}`);
  }, [stations, liveStationsSettled]);


  // Single Source of Truth: Geolocation Watch & Distance Updates
  // A signed-in driver whose phone is within the station geofence counts as a car there: the GPS
  // handler below refreshes that presence automatically (at most every 2 minutes per station), so
  // the queue status can tell whether anyone is actually at the station. Read through a ref because
  // the GPS watch is created once per profile and must see the latest stations and sign-in state.
  const presenceCtxRef = useRef({ stations, isAuthenticated, userKey: '' });
  presenceCtxRef.current = {
    stations,
    isAuthenticated,
    userKey: userProfile.email || userProfile.phone || 'default_driver',
  };
  const lastPresencePingRef = useRef<Record<string, number>>({});
  const lastFixRef = useRef<PingPosition | null>(null);

  // Tells the database this driver is at any station their fix is inside (guests are never counted).
  const pingPresenceFromFix = useCallback((fix: PingPosition, now: number) => {
    const presence = presenceCtxRef.current;
    if (!presence.isAuthenticated) return;
    for (const stationId of stationsToPing(fix, presence.stations, lastPresencePingRef.current, now)) {
      lastPresencePingRef.current[stationId] = now;
      void apiService
        .pingStationPresence(stationId, presence.userKey, PRESENCE_TTL_MINUTES)
        .then((count) => {
          // 0 means the count could not be read (the driver's own ping makes it at least 1).
          if (count > 0) {
            setStations((prev) => prev.map((st) => (st.id === stationId ? { ...st, activePresenceCount: count } : st)));
          }
        })
        .catch(() => {});
    }
  }, []);

  // A driver standing in a queue may get no new GPS callbacks (browsers stay quiet when the position
  // does not change), and a presence record lapses after 6 minutes. While the app is on screen,
  // keep announcing presence from the last fix so a car that is still there keeps counting.
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible' || !lastFixRef.current) return;
      pingPresenceFromFix(lastFixRef.current, Date.now());
    }, 60_000);
    return () => clearInterval(timer);
  }, [pingPresenceFromFix]);

  useEffect(() => {
    if (!('geolocation' in navigator)) {
      setGpsStatus('unavailable');
      return;
    }

    const handlePosSuccess = (pos: GeolocationPosition) => {
      const { latitude, longitude } = pos.coords;
      const coords = { lat: latitude, lng: longitude };
      setUserCoords(coords);
      setLiveCoords(coords);
      setGpsStatus('active');
      try {
        localStorage.setItem('gasfinder_user_coords', JSON.stringify(coords));
      } catch {
        // storage error
      }

      // Presence: tell the database this driver is at a station (guests are never counted).
      const now = Date.now();
      const fix: PingPosition = { lat: latitude, lng: longitude, accuracy: pos.coords.accuracy };
      lastFixRef.current = fix;
      pingPresenceFromFix(fix, now);
      // Dynamically compute exact distance & drive time for all stations relative to user's real GPS position
      setStations((prevStations) => {
        const updated = withDistancesFrom(prevStations, coords);

        // Sort by closest distance to driver's live location
        return updated.sort((a, b) => {
          const numA = parseFloat(a.distance) || 999;
          const numB = parseFloat(b.distance) || 999;
          return numA - numB;
        });
      });

      // At a station nobody has reported lately? Ask, whatever state it is in. Only a signed-in driver can report.
      const userKey = userProfile.email || userProfile.phone || 'default_driver';
      const nearbyStaleStation = isAuthenticated
        ? findArrivalStation(stationsRef.current, latitude, longitude, (id) => isStationOnCooldown(userKey, id, 2))
        : undefined;

      if (nearbyStaleStation && (!proximityAlertStation || proximityAlertStation.id !== nearbyStaleStation.id)) {
        setProximityVariant('arrival');
        track('arrival_prompt_shown', { station_id: nearbyStaleStation.id, source: 'geofence' });
        setProximityAlertStation(nearbyStaleStation);
        setStationCooldown(userKey, nearbyStaleStation.id);
        showToast(`You're near ${nearbyStaleStation.name}`, 'pin');
      }
    };

    const handlePosError = (err: GeolocationPositionError) => {
      console.debug('Geolocation watch status:', err.message);
      if (err.code === err.PERMISSION_DENIED) {
        setGpsStatus('denied');
        // Blocked means forgotten: no saved spot left to draw, measure from or alert on.
        setUserCoords(null);
        setLiveCoords(null);
        lastFixRef.current = null;
        try {
          localStorage.removeItem('gasfinder_user_coords');
        } catch {
          // storage error
        }
        showToast('Turn on location to find nearby stations');
      } else {
        setGpsStatus('unavailable');
      }
    };

    // Immediate acquisition on mount
    navigator.geolocation.getCurrentPosition(
      handlePosSuccess,
      handlePosError,
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 }
    );

    // Continuous watch for movement
    const watchId = navigator.geolocation.watchPosition(
      handlePosSuccess,
      handlePosError,
      {
        enableHighAccuracy: true,
        maximumAge: 15000,
        timeout: 20000,
      }
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [userProfile, isAuthenticated, proximityAlertStation]);

  // Kits directory data is a large JSON chunk; fetch it the first time the tab opens.
  const [conversionCenters, setConversionCenters] = useState<ConversionCenter[] | null>(null);
  useEffect(() => {
    if (activeTab === 'conversions' && !conversionCenters) {
      loadConversionCenters().then(setConversionCenters);
    }
  }, [activeTab, conversionCenters]);

  // "Did you fill up?" — when the driver returns after tapping Directions, offer a one-tap report.
  const followUpCtxRef = useRef({ stations, busy: false });
  followUpCtxRef.current = {
    stations,
    busy: !!proximityAlertStation || isReportModalOpen || authMode !== null || showSplash,
  };
  useEffect(() => {
    const check = () => {
      if (document.visibilityState !== 'visible' || followUpCtxRef.current.busy) return;
      const due = takeDueFollowUp();
      if (!due) return;
      const st = followUpCtxRef.current.stations.find((x) => x.id === due.id);
      if (!st) return;
      setProximityVariant('followup');
      track('followup_prompt_shown', { station_id: st.id });
      setProximityAlertStation(st);
    };
    document.addEventListener('visibilitychange', check);
    const t = setTimeout(check, 2500); // also covers reopening the app cold
    return () => {
      document.removeEventListener('visibilitychange', check);
      clearTimeout(t);
    };
  }, []);

  // Which screen the driver is on (funnel analysis).
  useEffect(() => {
    track('screen_view', { tab: activeTab });
  }, [activeTab]);

  // System back gesture / browser back closes the top-most screen instead of exiting the app.
  useBackLayer(!!activeDetailStation, () => setActiveDetailStation(null));
  useBackLayer(!!activeDiscussionPost, () => setActiveDiscussionPost(null));
  useBackLayer(!!activeChatPost, () => setActiveChatPost(null));
  useBackLayer(authMode === 'signup', () => setAuthMode(isAuthenticated ? null : 'onboarding'));

  const showToast = (msg: string, tone?: ToastTone) => {
    setGlobalToast({ msg, tone });
    setTimeout(() => setGlobalToast(null), 3500);
  };

  // The "Share the App" buttons open a sheet that explains the promo and shares the driver's link.
  const [isShareSheetOpen, setIsShareSheetOpen] = useState(false);
  const handleShareApp = () => {
    if (!FEATURES.ENABLE_REFERRALS) return;
    setIsShareSheetOpen(true);
  };

  // The round share button on the map always shares the bare app link, whatever ENABLE_REFERRALS
  // says: there is no working referral system, so it never carries a code or opens the promo sheet.
  const handleShareAppLink = async () => {
    const message = shareAppToast(await shareApp(null));
    if (message) showToast(message);
  };

  // Browsing (map, stations, community feed) stays open to guests; writing
  // (reports, comments, likes, suggestions) requires a verified session —
  // the backend enforces this too (RLS requires `authenticated`), so this is
  // about giving a clear prompt instead of a request silently failing.
  const requireAuth = (): boolean => {
    if (isAuthenticated) return true;
    showToast('Sign in to continue.');
    setAuthMode('signup');
    return false;
  };

  const handleSimulateProximityNudge = (requestedStation?: GasStation) => {
    const userKey = userProfile.email || userProfile.phone || 'default_driver';
    const userStateStations = stations.filter((st) => isSameState(st.state, alertArea));
    const candidate =
      requestedStation ||
      userStateStations.find((st) => isStationStale(st.lastUpdated, 30) && !isStationOnCooldown(userKey, st.id, 2)) ||
      userStateStations[0] ||
      stations[0];

    const stale = isStationStale(candidate.lastUpdated, 30);
    const onCooldown = isStationOnCooldown(userKey, candidate.id, 2);

    if (!stale) {
      showToast(`${candidate.name} was updated recently (${isIsoTimestamp(candidate.lastUpdated) ? formatRelativeTime(candidate.lastUpdated) : candidate.lastUpdated})`, 'warn');
      return;
    }

    if (onCooldown) {
      showToast(`Already asked about ${candidate.name} in the last 2 hours`, 'wait');
      return;
    }

    setProximityVariant('arrival');
    track('arrival_prompt_shown', { station_id: candidate.id, source: 'manual' });
    setProximityAlertStation(candidate);
    setStationCooldown(userKey, candidate.id);
    showToast(`You're near ${candidate.name}`, 'pin');
  };

  // Handlers
  const handleOpenStationDetail = async (station: GasStation) => {
    const userKey = userProfile.email || userProfile.phone || 'default_driver';
    // Opening a station's page from afar must not make the viewer a "car there": only a driver whose
    // phone is at the station is counted; everyone else just reads the current count.
    const atStation = isAuthenticated && !!userCoords && isAtStation(userCoords, station);
    const activeCount = atStation
      ? await apiService.pingStationPresence(station.id, userKey, PRESENCE_TTL_MINUTES)
      : (await apiService.fetchCarCounts())[station.id] ?? 0;
    const updatedStation = { ...station, activePresenceCount: activeCount };
    track('station_viewed', { station_id: station.id, status: station.status });
    setActiveDetailStation(updatedStation);
  };

  const handleOpenReportModal = (station: GasStation, initialStatus?: StationStatus) => {
    if (!requireAuth()) return;
    track('report_started', { station_id: station.id });
    setReportingStation(station);
    setReportInitialStatus(initialStatus);
    setIsReportModalOpen(true);
  };

  // A fresh GPS fix for the report sheet, asked for when the photo is taken and when the report is
  // submitted, so the reporting distance is checked against where the driver is at that moment.
  const getFreshPosition = useCallback(
    (): Promise<PingPosition | null> =>
      new Promise((resolve) => {
        if (!('geolocation' in navigator)) {
          resolve(null);
          return;
        }
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            const fix: PingPosition = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy };
            lastFixRef.current = fix;
            resolve(fix);
          },
          () => resolve(null),
          { enableHighAccuracy: true, maximumAge: 15000, timeout: 10000 },
        );
      }),
    [],
  );

  const submitReportFor = async (
    station: GasStation,
    newReport: DriverReport,
    newStatus: StationStatus,
  ) => {
    // Whatever route a report takes, it never posts without a live photo taken at the station.
    if (reportProofProblem(newReport, station)) {
      showToast('A photo taken at the station is required.', 'warn');
      return;
    }

    let updatedStations: GasStation[];
    try {
      updatedStations = await apiService.submitReport(station.id, newReport, newStatus);
    } catch (err) {
      const reason = err instanceof Error ? err.message : '';
      track('report_blocked', { station_id: station.id, stage: 'server', reason: reason.slice(0, 60) });
      showToast(reportRejectionMessage(reason), 'warn');
      return;
    }

    // Celebrate only once the report is really in.
    track('report_submitted', { status: newStatus, has_photo: true, source: 'form', station_id: station.id });
    setBurst({ status: newStatus, key: Date.now() });
    haptic(15);
    flashStations([station.id]);
    updateStationsWithAlerts(updatedStations);

    const activeSt = updatedStations.find((s) => s.id === station.id);
    if (activeSt) {
      if (activeDetailStation?.id === activeSt.id) {
        setActiveDetailStation(activeSt);
      }
      if (selectedStation?.id === activeSt.id) {
        setSelectedStation(activeSt);
      }
    }

    const broadcast = apiService.broadcastStatusUpdate(
      station,
      newReport,
      newStatus,
      userProfile.state || 'Abuja FCT'
    );

    const oldPoints = userProfile.communityPoints || 0;
    const oldTier = getDriverTier(oldPoints).currentTier;

    const award = await apiService.awardReportPoints(newReport.id, Boolean(newReport.isPhotoVerified));

    updateProfile((prev) => {
      const newTotalPoints = award.communityPoints ?? (prev.communityPoints || 0) + award.pointsAwarded;
      const newReportsCount = award.reportsCount ?? prev.reportsCount + 1;
      const newTier = getDriverTier(newTotalPoints).currentTier;
      if (newTier.id !== oldTier.id) {
        setUnlockedTierModal(newTier);
      }
      return {
        ...prev,
        reportsCount: newReportsCount,
        communityPoints: newTotalPoints,
      };
    });

    showToast(`Thanks! +${award.pointsAwarded} pts earned.`);
  };

  const handleSubmitReport = (newReport: DriverReport, newStatus: StationStatus) => {
    if (!reportingStation) return Promise.resolve();
    return submitReportFor(reportingStation, newReport, newStatus);
  };

  // A community manager's post shows at once; the next refresh from the database confirms it.
  const handleCommunityGasPosted = (stationId: string, available: boolean) => {
    const postedAt = new Date().toISOString();
    const patch = (st: GasStation): GasStation => ({
      ...st,
      managerState: available ? 'selling' : 'out',
      managerStateAt: postedAt,
      managerStateReason: undefined,
      managerStateUntil: undefined,
      // Like the database: only "gas available" sets the older flag (a "not available" post leaves it empty).
      managerSelling: available ? true : undefined,
      managerSellingAt: available ? postedAt : undefined,
    });
    setStations((prev) => prev.map((st) => (st.id === stationId ? patch(st) : st)));
    setActiveDetailStation((prev) => (prev && prev.id === stationId ? patch(prev) : prev));
  };

  const handleAddStationComment = async (stationId: string, commentText: string) => {
    if (!requireAuth()) return;
    // Optimistic local update so the comment appears instantly.
    const newComment = {
      id: `st-c-${Date.now()}`,
      author: userProfile.name,
      authorAvatar: userProfile.avatar,
      timeAgo: 'Just now',
      content: commentText,
    };
    setStations((prev) =>
      prev.map((st) => {
        if (st.id === stationId) {
          const updated = { ...st, stationComments: [newComment, ...(st.stationComments || [])] };
          if (activeDetailStation?.id === stationId) {
            setActiveDetailStation(updated);
          }
          return updated;
        }
        return st;
      })
    );
    showToast('Comment posted');

    // Sync to backend (Supabase station_comments table) when configured;
    // reconcile local state with the authoritative merged result.
    const updatedStations = await apiService.addStationComment(stationId, {
      author: userProfile.name,
      authorAvatar: userProfile.avatar,
      content: commentText,
    });
    setStations(updatedStations);
    const syncedStation = updatedStations.find((s) => s.id === stationId);
    if (syncedStation && activeDetailStation?.id === stationId) {
      setActiveDetailStation(syncedStation);
    }
  };

  const handleFlagReport = async (
    reportId: string,
    reason: 'wrong_status' | 'spam' | 'fake_photo' | 'other'
  ): Promise<boolean> => {
    if (!requireAuth()) return false;
    const res = await apiService.flagReport(reportId, reason);
    track('report_flagged', { reason, ok: res.ok });
    showToast(res.ok ? 'Thanks — we’ll review that report.' : res.error || 'Couldn’t send that.', res.ok ? 'ok' : 'warn');
    return res.ok;
  };

  const handleNavigate = (station: GasStation) => {
    setNavigatingStation(station);
  };

  const handleCreatePost = async (newPost: CommunityPost) => {
    if (!requireAuth()) return;
    const updatedPosts = await apiService.createPost(newPost);
    setPosts(updatedPosts);
    showToast('Post published');
  };

  const handleToggleLikePost = async (postId: string) => {
    if (!requireAuth()) return;
    // Optimistic flip so the tap feels instant.
    setPosts((prevPosts) =>
      prevPosts.map((p) => {
        if (p.id === postId) {
          const isLiked = !p.isLiked;
          const updated = { ...p, isLiked, likes: isLiked ? p.likes + 1 : Math.max(0, p.likes - 1) };
          if (activeDiscussionPost?.id === postId) {
            setActiveDiscussionPost(updated);
          }
          return updated;
        }
        return p;
      })
    );

    const result = await apiService.togglePostLike(postId);
    // No backend configured: the optimistic toggle above is the final state.
    if (!result) return;

    setPosts((prevPosts) =>
      prevPosts.map((p) => {
        if (p.id !== postId) return p;
        const reconciled = { ...p, isLiked: result.liked, likes: result.likeCount };
        if (activeDiscussionPost?.id === postId) {
          setActiveDiscussionPost(reconciled);
        }
        return reconciled;
      })
    );
  };

  const handleAddPostComment = async (postId: string, commentText: string) => {
    if (!requireAuth()) return;
    const newComment = {
      id: `post-c-${Date.now()}`,
      author: userProfile.name,
      authorAvatar: userProfile.avatar,
      timeAgo: 'Just now',
      content: commentText,
    };
    setPosts((prev) =>
      prev.map((p) => {
        if (p.id === postId) {
          const updated = { ...p, comments: [...(p.comments || []), newComment], repliesCount: (p.repliesCount || 0) + 1 };
          if (activeDiscussionPost?.id === postId) {
            setActiveDiscussionPost(updated);
          }
          return updated;
        }
        return p;
      })
    );

    const userKey = userProfile.email || userProfile.phone || 'default_driver';
    const updatedPosts = await apiService.addPostComment(
      postId,
      { author: userProfile.name, authorAvatar: userProfile.avatar, content: commentText },
      userKey
    );
    setPosts(updatedPosts);
    const syncedPost = updatedPosts.find((p) => p.id === postId);
    if (syncedPost && activeDiscussionPost?.id === postId) {
      setActiveDiscussionPost(syncedPost);
    }
  };

  const handleAuthComplete = () => {
    setAuthMode(null);
    showToast('Welcome to CNG-Connect!');
  };

  const handleSignOut = async () => {
    // Unlink this phone from the account first (removing it needs the sign-in): a phone that is handed on
    // or signed in as someone else must not keep getting the previous person's alerts.
    if (isPushSubscribed) {
      const supabase = await getSupabase();
      if (supabase) await unsubscribeThisDevice(supabase as unknown as RpcClient);
      setIsPushSubscribed(false);
      setIsPushGranted(false);
    }
    await signOut();
    setAuthMode('onboarding');
    showToast('Signed out');
  };

  if (isPasswordRecovery) {
    return <PasswordResetScreen />;
  }

  if (entrance) {
    const exitToApp = () => {
      window.location.href = '/';
    };
    return (
      <Suspense fallback={<div className="fixed inset-0 grid place-items-center text-slate-500">Loading…</div>}>
        <AdminScreen onExit={exitToApp} />
      </Suspense>
    );
  }

  const isMapHome = activeTab === 'map' && !activeDetailStation && !activeDiscussionPost && !activeChatPost;
  const isProfileHome = activeTab === 'profile' && !activeDetailStation && !activeDiscussionPost && !activeChatPost;
  // The station page has its own hero with back / favourite / share, so the app header is redundant on phones.
  const isStationDetail = !!activeDetailStation && !activeDiscussionPost && !activeChatPost;

  // Determine current view title and back button
  let headerTitle: string | undefined;
  let showHeaderBack = false;
  let onHeaderBack: (() => void) | undefined;

  if (activeChatPost) {
    headerTitle = undefined; // handled inside ChatScreen
    showHeaderBack = false;
  } else if (activeDiscussionPost) {
    headerTitle = 'Discussion';
    showHeaderBack = true;
    onHeaderBack = () => setActiveDiscussionPost(null);
  } else if (activeDetailStation) {
    headerTitle = undefined; // handled inside StationDetailScreen sticky header
    showHeaderBack = false;
  }

  return (
    <div className="min-h-screen bg-surface text-on-surface flex flex-col selection:bg-primary/20 selection:text-deep-teal">
      {/* Animated Splash Screen */}
      {showSplash && <SplashScreen onFinish={() => setShowSplash(false)} />}

      {/* Global Toast Notification */}
      {burst && <SuccessBurst key={burst.key} status={burst.status} onDone={() => setBurst(null)} />}

      {globalToast && (
        <div className="fixed top-20 left-1/2 -translate-x-1/2 z-50 bg-[#141d19]/95 text-white text-micro font-bold px-5 py-2.5 rounded-full shadow-2xl backdrop-blur-md animate-fade-in border border-white/10 text-center max-w-sm pointer-events-none">
          <span className="inline-flex items-center gap-2 justify-center">
            {globalToast.tone && <Icon name={TOAST_ICONS[globalToast.tone]} size={18} fill className={TOAST_COLORS[globalToast.tone]} />}
            <span>{globalToast.msg}</span>
          </span>
        </div>
      )}

      {/* Proximity Alert Banner (Simulated Push Notification) */}
      {proximityAlertStation && (
        <ProximityAlertBanner
          station={proximityAlertStation}
          variant={proximityVariant}
          onPickStatus={(st, status) => {
            // Reports need a live photo taken at the station, so a tap opens the report sheet on that status.
            setProximityAlertStation(null);
            handleOpenReportModal(st, status);
          }}
          onDismiss={() => {
            if (proximityVariant === 'followup') track('followup_dismissed', { station_id: proximityAlertStation.id });
            setProximityAlertStation(null);
          }}
        />
      )}

      {/* The app shell is inert (unreachable by keyboard / screen reader) while the
          onboarding or sign-up overlay is on top of it. */}
      <div className="contents" inert={authMode !== null}>
      {/* Desktop Persistent Left Sidebar (Visible at lg: 1024px and above) */}
      {!activeChatPost && (
        <Sidebar
          activeTab={activeTab}
          setActiveTab={(tab) => {
            setActiveDetailStation(null);
            setActiveDiscussionPost(null);
            setActiveTab(tab);
          }}
          userProfile={userProfile}
          onShareApp={FEATURES.ENABLE_REFERRALS ? handleShareApp : undefined}
          onOpenRoiCalculator={() => setIsRoiModalOpen(true)}
          forceLight
        />
      )}

      {/* Main Top Header (hidden in chat mode as chat has its own custom bar) */}
      {!activeChatPost && (
        <Header
          title={headerTitle || 'CNG-Connect'}
          showBack={showHeaderBack}
          onBack={onHeaderBack}
          onShareApp={FEATURES.ENABLE_REFERRALS ? handleShareApp : undefined}
          mobileHidden={isMapHome || isProfileHome || isStationDetail}
        />
      )}

      {/* Main Content Area — top pad clears the 56px header bar plus the safe-area inset it sits under */}
      <PullToRefresh
        onRefresh={() => refreshLiveRef.current()}
        disabled={!(activeTab === 'community' || activeDetailStation)}
      />
      <main
        className={`flex-1 overflow-y-auto relative lg:pt-[calc(3.5rem_+_max(env(safe-area-inset-top,0px),0.75rem))] lg:pb-24 lg:pl-64 ${
          isMapHome ? 'pt-0 pb-0' : isStationDetail ? 'pt-0 pb-0' : isProfileHome ? 'pt-0 pb-24' : 'pt-[calc(3.5rem_+_max(env(safe-area-inset-top,0px),0.75rem))] pb-24'
        }`}
      >
        <h1 className="sr-only lg:hidden">{headerTitle || (activeTab === 'map' ? 'CNG-Connect map' : activeTab === 'conversions' ? 'CNG kit centres' : activeTab === 'community' ? 'Community' : 'Profile')}</h1>
        {!isOnline && (
          <div className="fixed top-3 left-1/2 -translate-x-1/2 z-50 bg-deep-teal text-white text-overline font-bold px-4 py-1.5 rounded-full shadow-lg flex items-center gap-1.5 animate-pulse pointer-events-none">
            <span aria-hidden="true" className="material-symbols-outlined text-[16px] text-amber-400">wifi_off</span>
            <span>No network. Showing last known stations.</span>
          </div>
        )}
        <Suspense
          fallback={<ScreenSkeleton />}
        >
          {activeChatPost ? (
            <ChatScreen
              post={activeChatPost}
              onBack={() => setActiveChatPost(null)}
            />
          ) : activeDiscussionPost ? (
            <DiscussionScreen
              post={activeDiscussionPost}
              onBack={() => setActiveDiscussionPost(null)}
              onAddComment={handleAddPostComment}
              onToggleLike={handleToggleLikePost}
            />
          ) : activeDetailStation ? (
            <StationDetailScreen
              onFlagReport={handleFlagReport}
              station={detailStation ?? activeDetailStation}
              user={userProfile}
              isFavorite={favoriteStationIds.includes(activeDetailStation.id)}
              onToggleFavorite={toggleFavoriteStation}
              onBack={() => setActiveDetailStation(null)}
              onOpenReportModal={handleOpenReportModal}
              onNavigate={handleNavigate}
              onAddStationComment={handleAddStationComment}
              onCommunityPosted={handleCommunityGasPosted}
            />
          ) : activeTab === 'map' ? (
            <MapScreen
              flashIds={flashIds}
              stations={placedStations}
              homeState={userProfile.state}
              selectedStation={selectedStation}
              onSelectStation={(st) => setSelectedStation(st)}
              onOpenStationDetails={handleOpenStationDetail}
              onNavigate={handleNavigate}
              gpsStatus={gpsStatus}
              userGps={userCoords}
              areaPosition={liveCoords}
              onShareApp={handleShareAppLink}
              onGpsStatusChange={(status, coords) => {
                setGpsStatus(status);
                if (coords) {
                  setUserCoords(coords);
                  setLiveCoords(coords);
                }
              }}
              onSuggestStation={async (s) => {
                if (!requireAuth()) return;
                await apiService.addStationSuggestion(s);
                showToast('Station suggestion submitted!');
              }}
            />
          ) : activeTab === 'conversions' ? (
            conversionCenters ? (
              <ConversionCentersScreen
                centers={conversionCenters}
                onBookAppointment={(center) => setSelectedBookingCenter(center)}
              />
            ) : (
              <ScreenSkeleton />
            )
          ) : activeTab === 'community' ? (
            <CommunityScreen
              posts={posts}
              stations={placedStations}
              homeState={userProfile.state}
              areaPosition={liveCoords}
              onOpenDiscussion={(p) => setActiveDiscussionPost(p)}
              onOpenChat={(p) => setActiveChatPost(p)}
              onOpenCreatePost={() => setIsCreatePostOpen(true)}
              onOpenStationGroup={(st) => setActiveDetailStation(st)}
              onOpenNotifications={() => {
                handleSimulateProximityNudge();
              }}
              onToggleLikePost={handleToggleLikePost}
              onOpenConversions={() => setActiveTab('conversions')}
            />
          ) : (
            <ProfileScreen
              user={userProfile}
              onOpenOnboarding={() => setAuthMode('onboarding')}
              onOpenSignUp={() => setAuthMode('signup')}
              onSignOut={handleSignOut}
              onUpdateState={async (newState) => {
                if (!requireAuth()) return 'needs_sign_in';
                return (await updateProfile({ state: newState })).ok ? 'saved' : 'failed';
              }}
              onUpdateProfile={async (updatedUser) => {
                if (!requireAuth()) return 'needs_sign_in';
                return (await updateProfile(updatedUser)).ok ? 'saved' : 'failed';
              }}
              onUploadAvatar={isAuthenticated ? uploadAvatar : undefined}
              onOpenRoiCalculator={() => setIsRoiModalOpen(true)}
              isSignedIn={isAuthenticated}
              alertState={alertArea}
              favoriteCount={favoriteStationIds.length}
              isPushSubscribed={isPushSubscribed}
              isPushBusy={isPushBusy}
              onEnableAlerts={() => void enablePushAlerts()}
              onDisableAlerts={() => void disablePushAlerts()}
              onSendTestAlert={() => void handleSendTestAlert()}
              isSendingTestAlert={isSendingTestAlert}
              onTriggerProximityAlert={() => {
                handleSimulateProximityNudge();
                setActiveTab('map');
              }}
            />
          )}
        </Suspense>
      </main>
      </div>

      {/* Auth-Gated Onboarding & Registration Screen. There's no separate
          "login" mode anymore — email-OTP sign-in and sign-up are the same
          flow (Supabase creates the account on first verify), so both
          onStartSignUp and onStartLogin below lead to the same screen. */}
      {authMode !== null && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={authMode === 'signup' ? 'Sign in or sign up' : 'Welcome to CNG-Connect'}
          className="fixed inset-0 z-[60] bg-surface overflow-y-auto"
        >
          {authMode === 'onboarding' && (
            <OnboardingScreen
              onStartSignUp={() => setAuthMode('signup')}
              onStartLogin={() => setAuthMode('signup')}
              onExploreAsGuest={() => setAuthMode(null)}
            />
          )}

          {authMode === 'signup' && (
            <SignUpScreen
              onComplete={handleAuthComplete}
              onCancel={needsPhone ? undefined : () => (isAuthenticated ? setAuthMode(null) : setAuthMode('onboarding'))}
              onSignOut={handleSignOut}
              initialError={oauthError}
            />
          )}
        </div>
      )}

      {/* Lazy Loaded Modals */}
      <Suspense fallback={null}>
        {/* Book Conversion Kit Modal */}
        {selectedBookingCenter && (
          <BookConversionModal
            center={selectedBookingCenter}
            user={userProfile}
            onClose={() => setSelectedBookingCenter(null)}
            onSuccess={(appointmentInfo) => {
              showToast(`Appointment requested at ${appointmentInfo.centerName} for ${appointmentInfo.preferredDate}!`);
              setSelectedBookingCenter(null);
            }}
          />
        )}

        {/* Modals */}
        {isReportModalOpen && reportingStation && (
          <ReportStatusModal
            station={reportingStation}
            user={userProfile}
            getPosition={() => lastFixRef.current}
            getFreshPosition={getFreshPosition}
            initialStatus={reportInitialStatus}
            onClose={() => {
              setIsReportModalOpen(false);
              setReportingStation(null);
              setReportInitialStatus(undefined);
            }}
            onSubmitReport={handleSubmitReport}
          />
        )}

        <CreatePostModal
          isOpen={isCreatePostOpen}
          user={userProfile}
          onClose={() => setIsCreatePostOpen(false)}
          onSubmitPost={handleCreatePost}
        />

        {FEATURES.ENABLE_REFERRALS && isShareSheetOpen && (
          <ShareAppSheet
            onClose={() => setIsShareSheetOpen(false)}
            onSignIn={() => {
              setIsShareSheetOpen(false);
              setAuthMode('signup');
            }}
            onToast={showToast}
          />
        )}

        {navigatingStation && (
          <LiveNavigationModal
            station={navigatingStation}
            onClose={() => setNavigatingStation(null)}
          />
        )}

        <CngRoiCalculatorModal
          isOpen={isRoiModalOpen}
          onClose={() => setIsRoiModalOpen(false)}
          onOpenConversions={() => {
            setIsRoiModalOpen(false);
            setActiveTab('conversions');
          }}
        />
      </Suspense>

      {/* Bottom Navigation Bar (Shown when not in sub-screens or auth modals) */}
      {!activeDetailStation && !activeDiscussionPost && !activeChatPost && !authMode && (
        <>
          <BottomNav
            activeTab={activeTab}
            onTabChange={(tab) => {
              setActiveDetailStation(null);
              setActiveDiscussionPost(null);
              setActiveChatPost(null);
              setActiveTab(tab);
            }}
          />
          {!showSplash && <InstallPrompt />}
          {!showSplash && showPushPrompt && (
            <PushAlertPrompt
              busy={isPushBusy}
              onAccept={() => {
                void enablePushAlerts().then(() => setShowPushPrompt(false));
              }}
              onDismiss={() => setShowPushPrompt(false)}
            />
          )}
        </>
      )}

      {/* Driver Reputation Level-Up Celebration Modal */}
      {unlockedTierModal && (
        <ReputationLevelModal
          isOpen={Boolean(unlockedTierModal)}
          tier={unlockedTierModal}
          totalPoints={userProfile.communityPoints || 0}
          onClose={() => setUnlockedTierModal(null)}
          onOpenProfile={() => {
            setActiveDetailStation(null);
            setActiveDiscussionPost(null);
            setActiveTab('profile');
          }}
        />
      )}

      {/* PWA Service Worker Update & Offline Notification Toast */}
      <PwaUpdateToast />
    </div>
  );
};

export default App;
