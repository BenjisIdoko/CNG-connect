import { GasStation, DriverReport, CommunityPost, StationStatus, VerificationLevel, StationMedia, StationSuggestion, CommentItem } from '../types';
import { INITIAL_STATIONS, INITIAL_POSTS, deduplicateStations, dropRetiredStations, SHOW_EV_STATIONS } from '../data/mockData';
import { getSupabase, isSupabaseConfigured, restSelect, restRpc } from './supabaseClient';
import { checkNotificationPermission } from '../utils/permissionManager';
import { formatRelativeTime } from '../utils/timeUtils';
import { normalizeStatus } from '../utils/stationFreshness';
import { carCountsToMap } from '../utils/carCounts';
import { buildLeaderboard, LeaderboardDriver, LeaderboardProfileRow } from '../utils/reputationEngine';
import {
  MEDIA_LIST_COLUMNS,
  REPORT_LIST_COLUMNS,
  mediaListQuery,
  reportListQuery,
  stationPhotoQueries,
  type StationPhotos,
} from '../utils/stationPhotos';

// Helper: Calculate verification level and weight according to schema rules
export function calculateVerificationMetadata(report: DriverReport): {
  verificationLevel: VerificationLevel;
  verificationWeight: number;
} {
  if (report.verified && report.isPhotoVerified) {
    return {
      verificationLevel: 'verified_live_photo',
      verificationWeight: 1.0,
    };
  }
  
  if (report.comment && report.comment.includes('1-tap geofence update')) {
    return {
      verificationLevel: 'quick_tap_geofence',
      verificationWeight: 0.5,
    };
  }

  return {
    verificationLevel: 'unverified_text',
    verificationWeight: 0.5,
  };
}

// LocalStorage Persistence Fallback Keys
const STATIONS_STORAGE_KEY = 'gasfinder_stations_v10';
const POSTS_STORAGE_KEY = 'gasfinder_posts_v10';

const memoryStore: Record<string, string> = {};

function getStorageItem(key: string): string | null {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(key);
    }
  } catch {
    // Fallback
  }
  return memoryStore[key] || null;
}

function setStorageItem(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, value);
      return;
    }
  } catch {
    // Fallback
  }
  memoryStore[key] = value;
}

function removeStorageItem(key: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(key);
      return;
    }
  } catch {
    // Fallback
  }
  delete memoryStore[key];
}

function purgeStaleLocalStorage() {
  try {
    const keysToRemove = [
      'gasfinder_stations_v1',
      'gasfinder_stations_v2',
      'gasfinder_stations_v3',
      'gasfinder_stations_v4',
      'gasfinder_stations_v5',
      'gasfinder_stations_v6',
      'gasfinder_stations_v7',
      'gasfinder_stations_v8',
      'gasfinder_stations_v9',
      'gasfinder_posts_v1',
      'gasfinder_posts_v2',
      'gasfinder_posts_v3',
      'gasfinder_posts_v4',
      'gasfinder_posts_v5',
      'gasfinder_posts_v6',
      'gasfinder_posts_v7',
      'gasfinder_posts_v8',
      'gasfinder_posts_v9',
    ];
    keysToRemove.forEach((k) => removeStorageItem(k));
  } catch {
    // Ignore storage errors
  }
}

// Drops EV charging stations when SHOW_EV_STATIONS is off — applied here too
// (not just at INITIAL_STATIONS) in case a stale localStorage cache from
// before this flag existed still has them.
function applyStationTypeVisibility(stations: GasStation[]): GasStation[] {
  return dropRetiredStations(SHOW_EV_STATIONS ? stations : stations.filter((s) => s.stationType !== 'ev_charging'));
}

// Older builds cached the literal text 'Just now' as a station/report time. It can
// never age, so treat it as "unknown time" instead of showing it as fresh forever.
function dropLegacyJustNow(stations: GasStation[]): GasStation[] {
  return stations.map((st) => {
    const needsFix = st.lastUpdated === 'Just now' || st.reports?.some((r) => r.timestamp === 'Just now');
    if (!needsFix) return st;
    return {
      ...st,
      lastUpdated: st.lastUpdated === 'Just now' ? '' : st.lastUpdated,
      reports: st.reports?.map((r) => (r.timestamp === 'Just now' ? { ...r, timestamp: '' } : r)),
    };
  });
}

function getLocalStations(): GasStation[] {
  purgeStaleLocalStorage();
  try {
    const saved = getStorageItem(STATIONS_STORAGE_KEY);
    if (!saved) return applyStationTypeVisibility(deduplicateStations(INITIAL_STATIONS));
    const parsed = JSON.parse(saved);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return applyStationTypeVisibility(deduplicateStations(INITIAL_STATIONS));
    }
    return applyStationTypeVisibility(deduplicateStations(dropLegacyJustNow(parsed)));
  } catch {
    return applyStationTypeVisibility(deduplicateStations(INITIAL_STATIONS));
  }
}

function saveLocalStations(stations: GasStation[]) {
  try {
    setStorageItem(STATIONS_STORAGE_KEY, JSON.stringify(stations));
  } catch (e) {
    console.error('Failed to save stations locally', e);
  }
}

function getLocalPosts(): CommunityPost[] {
  try {
    const saved = getStorageItem(POSTS_STORAGE_KEY);
    return saved ? JSON.parse(saved) : INITIAL_POSTS;
  } catch {
    return INITIAL_POSTS;
  }
}

function saveLocalPosts(posts: CommunityPost[]) {
  try {
    setStorageItem(POSTS_STORAGE_KEY, JSON.stringify(posts));
  } catch (e) {
    console.error('Failed to save posts locally', e);
  }
}

/**
 * The four tables behind the station list. Tries a plain REST read first (fast, no
 * supabase-js download); falls back to the full client if any request is refused.
 */
async function loadStationTables(): Promise<{
  stationsData: any[];
  reportsData: any[];
  mediaData: any[];
  commentsData: any[];
} | null> {
  const [stationsData, reportsData, mediaData, commentsData] = await Promise.all([
    restSelect('stations', 'select=*&order=name.asc'),
    // No photo columns: see stationPhotos.ts. A station's pictures load when its page opens.
    restSelect('station_reports', reportListQuery),
    restSelect('station_media', mediaListQuery),
    restSelect('station_comments', 'select=*&order=created_at.desc'),
  ]);
  if (stationsData && reportsData && mediaData && commentsData) {
    return { stationsData, reportsData, mediaData, commentsData };
  }

  const supabase = await getSupabase();
  if (!supabase) return null;
  const { data: stations, error: stationsError } = await supabase
    .from('stations')
    .select('*')
    .order('name', { ascending: true });
  if (stationsError || !stations) {
    console.warn('Supabase fetch stations error, using local fallback:', stationsError);
    return null;
  }
  const { data: reports } = await supabase.from('station_reports').select(REPORT_LIST_COLUMNS.join(',')).order('created_at', { ascending: false });
  const { data: media } = await supabase.from('station_media').select(MEDIA_LIST_COLUMNS.join(','));
  const { data: comments } = await supabase.from('station_comments').select('*').order('created_at', { ascending: false });
  return { stationsData: stations, reportsData: reports || [], mediaData: media || [], commentsData: comments || [] };
}

// The car counts from the last refresh that worked. A failed refresh keeps showing them for a few
// minutes (a presence record lives 6 minutes) instead of making every count vanish at once.
const CAR_COUNTS_MAX_KEEP_MS = 10 * 60 * 1000;
let lastGoodCarCounts: { counts: Record<string, number>; at: number } | null = null;

// Pictures fetched for a station page, kept for a few minutes so reopening the page costs nothing.
const PHOTO_CACHE_MS = 5 * 60 * 1000;
const photoCache = new Map<string, { at: number; photos: StationPhotos }>();
const photoInFlight = new Map<string, Promise<StationPhotos>>();

/** The database refused (or never received) a report; `message` is its reason. Nothing was kept. */
export class ReportRejectedError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'ReportRejectedError';
  }
}

export const apiService = {
  /**
   * The pictures for one station's reports and media. The station list leaves them out (they are most of
   * the data), so the station page asks for them here. Returns no pictures, never an error, if it cannot.
   */
  fetchStationPhotos(stationId: string): Promise<StationPhotos> {
    const hit = photoCache.get(stationId);
    if (hit && Date.now() - hit.at < PHOTO_CACHE_MS) return Promise.resolve(hit.photos);
    const pending = photoInFlight.get(stationId);
    if (pending) return pending;

    const queries = stationPhotoQueries(stationId);
    const request = Promise.all([restSelect<any>('station_reports', queries.reports), restSelect<any>('station_media', queries.media)])
      .then(([reports, media]) => {
        const photos: StationPhotos = {
          reports: Object.fromEntries((reports ?? []).filter((r) => r.photo).map((r) => [r.id, r.photo as string])),
          media: Object.fromEntries((media ?? []).filter((m) => m.media_url).map((m) => [m.id, m.media_url as string])),
        };
        // Only a complete answer is kept; a refused read is tried again next time.
        if (reports && media) photoCache.set(stationId, { at: Date.now(), photos });
        return photos;
      })
      .finally(() => photoInFlight.delete(stationId));
    photoInFlight.set(stationId, request);
    return request;
  },

  /**
   * Fetch all stations with driver reports, station media, and group information.
   */
  async fetchStations(): Promise<GasStation[]> {
    if (isSupabaseConfigured) {
      try {
        const [tables, carCounts] = await Promise.all([loadStationTables(), apiService.fetchCarCounts()]);
        if (!tables) return getLocalStations();
        const { stationsData, reportsData, mediaData, commentsData } = tables;

        // Map Supabase snake_case records to frontend GasStation objects
        const stations: GasStation[] = stationsData.map((s: any) => {
          const stationReports: DriverReport[] = (reportsData || [])
            .filter((r: any) => r.station_id === s.id)
            .map((r: any) => ({
              id: r.id,
              author: r.author,
              authorAvatar: r.author_avatar,
              verified: r.verified,
              isPhotoVerified: r.is_photo_verified,
              verificationLevel: r.verification_level as VerificationLevel,
              verificationWeight: Number(r.verification_weight || 0.5),
              // `timestamp` is stored as the literal text 'Just now' (never advances), so
              // derive the real time from created_at.
              timestamp: r.created_at || (r.timestamp === 'Just now' ? '' : r.timestamp),
              status: normalizeStatus(r.status),
              statusLabel: r.status_label,
              waitMinutes: r.wait_minutes,
              cngPriceNaira: r.cng_price_naira != null ? Number(r.cng_price_naira) : undefined,
              comment: r.comment,
              likes: r.likes ?? 0,
              dislikes: r.dislikes ?? 0,
              photo: r.photo,
              photoLat: r.photo_lat != null ? Number(r.photo_lat) : undefined,
              photoLng: r.photo_lng != null ? Number(r.photo_lng) : undefined,
            }));

          const stationMedia: StationMedia[] = (mediaData || [])
            .filter((m: any) => m.station_id === s.id)
            .map((m: any) => ({
              id: m.id,
              stationId: m.station_id,
              reportId: m.report_id,
              mediaUrl: m.media_url ?? '',
              isVerified: m.is_verified,
              geoLat: m.geo_lat,
              geoLng: m.geo_lng,
              geoAccuracyMeters: m.geo_accuracy_meters,
              photoTimestamp: m.photo_timestamp,
              perceptualHash: m.perceptual_hash,
            }));

          const stationComments: CommentItem[] = (commentsData || [])
            .filter((c: any) => c.station_id === s.id)
            .map((c: any) => ({
              id: c.id,
              author: c.author,
              authorAvatar: c.author_avatar,
              timeAgo: formatRelativeTime(c.created_at),
              content: c.content,
            }));

          return {
            id: s.id,
            name: s.name,
            address: s.address,
            city: s.city,
            state: s.state,
            distance: s.distance || '',
            driveTime: s.drive_time || '',
            status: normalizeStatus(s.status),
            statusLabel: s.status_label || 'No recent reports',
            cngPrice: s.cng_price != null ? Number(s.cng_price) : undefined,
            priceTrend: s.price_trend || undefined,
            pumpPressure: s.pump_pressure != null ? Number(s.pump_pressure) : undefined,
            // The station's own staff: "selling now" and a live pressure reading, with server times.
            managerSelling: typeof s.manager_selling === 'boolean' ? s.manager_selling : undefined,
            managerSellingAt: s.manager_selling_at || undefined,
            managerState:
              s.manager_state === 'closed' || s.manager_state === 'open' || s.manager_state === 'selling' || s.manager_state === 'out'
                ? s.manager_state
                : undefined,
            managerStateAt: s.manager_state_at || undefined,
            managerStateReason: ['supply', 'fault', 'power', 'other'].includes(s.manager_state_reason) ? s.manager_state_reason : undefined,
            managerStateUntil: s.manager_state_until || undefined,
            livePressureBar: s.live_pressure_bar != null ? Number(s.live_pressure_bar) : undefined,
            livePressureAt: s.live_pressure_at || undefined,
            busyEstimate: s.busy_estimate || undefined,
            // stations.last_updated is also the literal 'Just now' after any report; the
            // newest report's real time is the truth.
            lastUpdated:
              stationReports[0]?.timestamp || (s.last_updated === 'Just now' ? '' : s.last_updated || ''),
            verifiedByCommunity: s.verified_by_community ?? false,
            isPiCngAccredited: s.is_picng_accredited ?? false,
            operator: s.operator,
            phone: s.phone,
            lat: Number(s.lat),
            lng: Number(s.lng),
            images: s.images || [],
            reports: stationReports,
            stationMedia: stationMedia,
            // Cars at the station's geofence right now, from the counts-only database function.
            activePresenceCount: carCounts[s.id] ?? 0,
            stationComments,
            stationNotice: s.station_notice,
            locationPrecision: s.location_precision,
            area: s.area,
            accuracyRadiusM: s.accuracy_radius_m,
            needsPinReview: s.needs_pin_review ?? false,
            stationType: (s.station_type || 'cng') as 'cng' | 'ev_charging',
            connectorTypes: s.connector_types || undefined,
            chargingSpeedKw: s.charging_speed_kw ?? undefined,
            pricePerKwh: s.price_per_kwh ?? undefined,
            totalPorts: s.total_ports ?? undefined,
            network: s.network ?? undefined,
            opensAt: s.opens_at ?? null,
            closesAt: s.closes_at ?? null,
            is24Hours: s.is_24_hours ?? false,
            hoursNote: s.hours_note ?? null,
          };
        });

        const visibleStations = applyStationTypeVisibility(stations);
        if (visibleStations.length > 0) {
          saveLocalStations(visibleStations);
          return visibleStations;
        }
        return getLocalStations();
      } catch (err) {
        console.error('API Service fetchStations failed:', err);
        return getLocalStations();
      }
    }

    return getLocalStations();
  },

  /**
   * Submit a new driver status report for a station.
   */
  async submitReport(
    stationId: string,
    report: DriverReport,
    newStatus: StationStatus
  ): Promise<GasStation[]> {
    const { verificationLevel, verificationWeight } = calculateVerificationMetadata(report);
    const enrichedReport: DriverReport = {
      ...report,
      verificationLevel,
      verificationWeight,
    };

    const statusLabels: Record<StationStatus, string> = {
      full: 'Full stock',
      queue: 'Queuing',
      out: 'Out of gas',
      unknown: 'No recent reports',
    };

    // 1. ALWAYS update local cache and persist to localStorage (gasfinder_stations_v7)
    const currentStations = getLocalStations();
    const updatedLocalStations = currentStations.map((st) => {
      if (st.id === stationId) {
        const existingReports = st.reports || [];
        const filteredReports = existingReports.filter((r) => r.id !== enrichedReport.id);
        return {
          ...st,
          status: newStatus,
          statusLabel: statusLabels[newStatus],
          lastUpdated: new Date().toISOString(),
          reports: [enrichedReport, ...filteredReports],
        };
      }
      return st;
    });

    saveLocalStations(updatedLocalStations);

    // This station has a new report, and maybe a new picture: drop the pictures kept for its page.
    photoCache.delete(stationId);

    // 2. Sync to Supabase if configured (log errors clearly; never fail silently)
    const supabase = isSupabaseConfigured ? await getSupabase() : null;
    if (supabase) {
      try {
        // A. Insert into station_reports table
        const { error: reportError } = await supabase.from('station_reports').insert({
          id: enrichedReport.id,
          station_id: stationId,
          author: enrichedReport.author,
          author_avatar: enrichedReport.authorAvatar,
          verified: enrichedReport.verified,
          is_photo_verified: enrichedReport.isPhotoVerified,
          verification_level: verificationLevel,
          verification_weight: verificationWeight,
          timestamp: enrichedReport.timestamp,
          status: enrichedReport.status,
          status_label: enrichedReport.statusLabel,
          wait_minutes: enrichedReport.waitMinutes || 0,
          comment: enrichedReport.comment,
          likes: enrichedReport.likes,
          dislikes: enrichedReport.dislikes || 0,
          photo: enrichedReport.photo,
          // Only sent when a driver entered a price, so reports still insert on a database
          // that has not had supabase/add-report-cng-price.sql applied yet.
          ...(enrichedReport.cngPriceNaira != null ? { cng_price_naira: enrichedReport.cngPriceNaira } : {}),
          // Where the phone was when the photo was taken (a report needs it to be within the reporting distance of the station).
          ...(enrichedReport.photoLat != null && enrichedReport.photoLng != null
            ? { photo_lat: enrichedReport.photoLat, photo_lng: enrichedReport.photoLng }
            : {}),
        });

        if (reportError) {
          console.error('Supabase station_reports insert failed:', reportError.message, reportError);
          // Not posted: take back the optimistic copy on this phone and tell the caller, so the driver is not
          // shown a report nobody else can see.
          saveLocalStations(currentStations);
          throw new ReportRejectedError(reportError.message);
        }

        // B. Insert into station_media table if photo attached
        if (enrichedReport.photo) {
          const targetStation = currentStations.find((s) => s.id === stationId);
          let mediaLat = targetStation?.lat ?? 9.0765;
          let mediaLng = targetStation?.lng ?? 7.4853;
          try {
            const savedUserCoords = getStorageItem('gasfinder_user_coords');
            if (savedUserCoords) {
              const parsedCoords = JSON.parse(savedUserCoords);
              if (parsedCoords?.lat && parsedCoords?.lng) {
                mediaLat = parsedCoords.lat;
                mediaLng = parsedCoords.lng;
              }
            }
          } catch {
            // fallback to station coords
          }

          const { error: mediaError } = await supabase.from('station_media').insert({
            station_id: stationId,
            report_id: enrichedReport.id,
            media_url: enrichedReport.photo,
            is_verified: Boolean(enrichedReport.isPhotoVerified),
            geo_lat: mediaLat,
            geo_lng: mediaLng,
            geo_accuracy_meters: 10,
            photo_timestamp: new Date().toISOString(),
            perceptual_hash: `phash-${Date.now()}`,
          });

          if (mediaError) {
            console.error('Supabase station_media insert failed:', mediaError.message, mediaError);
          }
          // The rows are in now: a page that read this station's pictures a moment ago did not see this one.
          photoCache.delete(stationId);
        }

        // C. Update station status via SECURITY DEFINER RPC report_station_status
        if (newStatus !== 'unknown') {
          const { error: rpcError } = await supabase.rpc('report_station_status', {
            p_station_id: stationId,
            p_status: newStatus,
            p_status_label: statusLabels[newStatus],
          });

          if (rpcError) {
            console.error('Supabase report_station_status rpc failed:', rpcError.message, rpcError);
          }
        }

        // D. Fetch updated stations from Supabase and merge local report
        const freshStations = await this.fetchStations();
        if (freshStations && freshStations.length > 0) {
          const mergedStations = freshStations.map((st) => {
            if (st.id === stationId) {
              const existingReports = st.reports || [];
              const hasReport = existingReports.some((r) => r.id === enrichedReport.id);
              const reports = hasReport ? existingReports : [enrichedReport, ...existingReports];
              return {
                ...st,
                status: newStatus,
                statusLabel: statusLabels[newStatus],
                lastUpdated: new Date().toISOString(),
                reports,
              };
            }
            return st;
          });

          saveLocalStations(mergedStations);
          return mergedStations;
        }
      } catch (err) {
        if (err instanceof ReportRejectedError) throw err;
        console.error('API Service submitReport Supabase exception, using updated local cache:', err);
      }
    }

    // 3. Return full updated stations list
    return updatedLocalStations;
  },

  /**
   * Award reputation points for a just-submitted report via a server-side
   * RPC (award_report_points) rather than computing and writing the new
   * total client-side — the DB validates report ownership, derives the
   * points from the report's own is_photo_verified value, and is idempotent
   * per report_id so this can't be called repeatedly to farm points.
   * Falls back to the old client-computed amount when Supabase isn't
   * configured (offline/local-only mode), so behavior is unchanged there.
   */
  async awardReportPoints(
    reportId: string,
    isPhotoVerified: boolean
  ): Promise<{ pointsAwarded: number; communityPoints?: number; reportsCount?: number }> {
    const fallback = { pointsAwarded: isPhotoVerified ? 100 : 50 };
    const supabase = isSupabaseConfigured ? await getSupabase() : null;
    if (!supabase) return fallback;
    try {
      const { data, error } = await supabase.rpc('award_report_points', { p_report_id: reportId });
      if (error || !data) {
        console.error('award_report_points failed:', error?.message);
        return fallback;
      }
      return {
        pointsAwarded: data.points_awarded,
        communityPoints: data.community_points,
        reportsCount: data.reports_count,
      };
    } catch (err) {
      console.error('award_report_points exception:', err);
      return fallback;
    }
  },

  /**
   * Fetch all community posts. Pass the current driver's userKey to also
   * resolve which posts they've personally liked (post_likes is the source
   * of truth for that; community_posts.likes is just the cached count).
   */
  async fetchPosts(userKey?: string): Promise<CommunityPost[]> {
    const supabase = isSupabaseConfigured ? await getSupabase() : null;
    if (supabase) {
      try {
        const { data, error } = await supabase
          .from('community_posts')
          .select('*')
          .order('created_at', { ascending: false });

        if (error || !data || data.length === 0) {
          return getLocalPosts();
        }

        const { data: commentsData } = await supabase
          .from('post_comments')
          .select('*')
          .order('created_at', { ascending: true });

        let likedPostIds = new Set<string>();
        if (userKey) {
          const { data: likesData } = await supabase
            .from('post_likes')
            .select('post_id')
            .eq('user_key', userKey);
          likedPostIds = new Set((likesData || []).map((l: any) => l.post_id));
        }

        return data.map((p: any) => {
          const postComments: CommentItem[] = (commentsData || [])
            .filter((c: any) => c.post_id === p.id)
            .map((c: any) => ({
              id: c.id,
              author: c.author,
              authorAvatar: c.author_avatar,
              timeAgo: formatRelativeTime(c.created_at),
              content: c.content,
            }));

          return {
            id: p.id,
            author: p.author,
            authorAvatar: p.author_avatar,
            verified: p.verified,
            timeAgo: p.time_ago,
            category: p.category,
            categoryLabel: p.category_label,
            title: p.title,
            content: p.content,
            image: p.image,
            likes: p.likes || 0,
            isLiked: likedPostIds.has(p.id),
            repliesCount: postComments.length || p.replies_count || 0,
            comments: postComments,
            isListing: p.is_listing,
            price: p.price,
            carDetails: p.car_details,
          };
        });
      } catch {
        return getLocalPosts();
      }
    }

    return getLocalPosts();
  },

  /**
   * Create a new community post.
   */
  async createPost(newPost: CommunityPost): Promise<CommunityPost[]> {
    const supabase = isSupabaseConfigured ? await getSupabase() : null;
    if (supabase) {
      try {
        const { error: insertError } = await supabase.from('community_posts').insert({
          id: newPost.id,
          author: newPost.author,
          author_avatar: newPost.authorAvatar,
          verified: newPost.verified,
          time_ago: newPost.timeAgo,
          category: newPost.category,
          category_label: newPost.categoryLabel,
          title: newPost.title,
          content: newPost.content,
          image: newPost.image,
          likes: newPost.likes,
          replies_count: newPost.repliesCount,
          comments: newPost.comments || [],
          is_listing: newPost.isListing,
          price: newPost.price,
          car_details: newPost.carDetails,
        });
        if (insertError) {
          console.error('Supabase community_posts insert failed:', insertError.message);
        }

        return await this.fetchPosts();
      } catch (err) {
        console.error('API Service createPost failed, using local fallback:', err);
      }
    }

    const currentPosts = getLocalPosts();
    const updated = [newPost, ...currentPosts];
    saveLocalPosts(updated);
    return updated;
  },

  /**
   * How many cars are at each station's geofence right now (stations with none are absent).
   * Never throws: with no database, or on any failure, it returns an empty map.
   */
  async fetchCarCounts(): Promise<Record<string, number>> {
    if (!isSupabaseConfigured) return {};
    const remember = (counts: Record<string, number>) => {
      lastGoodCarCounts = { counts, at: Date.now() };
      return counts;
    };

    const viaRest = await restRpc<unknown>('station_car_counts');
    if (viaRest !== null) return remember(carCountsToMap(viaRest));
    try {
      const supabase = await getSupabase();
      if (supabase) {
        const { data, error } = await supabase.rpc('station_car_counts');
        if (!error) return remember(carCountsToMap(data));
      }
    } catch {
      /* fall through to the last good answer */
    }

    // Neither route worked. Keep showing the last good answer for a while rather than dropping every
    // "N cars here" line to zero on a blip, then give up so a long outage cannot show old counts.
    if (lastGoodCarCounts && Date.now() - lastGoodCarCounts.at <= CAR_COUNTS_MAX_KEEP_MS) {
      return lastGoodCarCounts.counts;
    }
    return {};
  },

  /**
   * Register or refresh driver ephemeral proximity presence (expires_at > now()).
   * Returns the number of cars now at that station.
   */
  async pingStationPresence(stationId: string, userKey: string, ttlMinutes = 6): Promise<number> {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + ttlMinutes * 60 * 1000).toISOString();
    const nowIso = now.toISOString();

    const supabase = isSupabaseConfigured ? await getSupabase() : null;

    if (supabase) {
      try {
        // onConflict must target the table's real UNIQUE constraint
        // (station_id, user_key) — the primary key is a separate uuid `id`
        // column, so without this every repeat ping for the same driver at
        // the same station would try to INSERT a new row and fail the
        // UNIQUE(station_id, user_key) constraint instead of updating it.
        const { error: pingError } = await supabase.from('station_presence').upsert(
          {
            station_id: stationId,
            user_key: userKey,
            last_ping_at: nowIso,
            expires_at: expiresAt,
          },
          { onConflict: 'station_id,user_key' }
        );
        if (pingError) {
          console.error('Supabase station_presence upsert failed:', pingError.message);
        }

        // The rows themselves are private; only the per-station count is public.
        const counts = await apiService.fetchCarCounts();
        return counts[stationId] ?? 0;
      } catch (err) {
        console.error('API Service pingStationPresence failed:', err);
      }
    }

    return 0; // No backend configured or reachable — no presence data
  },

  /**
   * Check if driver currently has an active row in station_presence (expires_at > now()).
   * Gates submission of live status reports and pump photo updates.
   */
  async hasActivePresence(stationId: string, userKey: string): Promise<boolean> {
    const nowIso = new Date().toISOString();

    const supabase = isSupabaseConfigured ? await getSupabase() : null;

    if (supabase) {
      try {
        const { data } = await supabase
          .from('station_presence')
          .select('id')
          .eq('station_id', stationId)
          .eq('user_key', userKey)
          .gt('expires_at', nowIso)
          .single();

        return Boolean(data);
      } catch (err) {
        console.debug('API Service hasActivePresence query:', err);
      }
    }

    // Default fallback: return false (fail-closed/secure)
    return false;
  },

  /**
   * Send state-scoped status broadcast notification.
   * Delivered ONLY to drivers whose registered/detected state matches station.state.
   * Not nationwide, not proximity-gated.
   */
  broadcastStatusUpdate(
    station: GasStation,
    report: DriverReport,
    newStatus: StationStatus,
    targetUserState?: string
  ): { title: string; message: string; state: string; isDelivered: boolean; reason?: string } {
    const statusLabels: Record<StationStatus, string> = {
      full: 'Full Stock',
      queue: 'Queuing Line',
      out: 'Out of Gas',
      unknown: 'No recent reports',
    };

    const perm = checkNotificationPermission(targetUserState, station.state);
    const label = statusLabels[newStatus] || newStatus;
    const title = `📢 State Broadcast [${station.state}]`;
    const message = `Status update at ${station.name}: Changed to ${label} by ${report.author}.`;

    if (!perm.allowed) {
      console.log(`[STATE BROADCAST BLOCKED - ${station.state}]:`, perm.reason);
      return {
        title,
        message,
        state: station.state,
        isDelivered: false,
        reason: perm.reason,
      };
    }

    console.log(`[STATE BROADCAST DELIVERED - ${station.state}]:`, message);

    return {
      title,
      message,
      state: station.state,
      isDelivered: true,
    };
  },

  /**
   * Flag a report as wrong/spam/fake. Three distinct open flags hide it (DB trigger);
   * admins review the rest in the moderation queue.
   */
  async flagReport(reportId: string, reason: 'wrong_status' | 'spam' | 'fake_photo' | 'other'): Promise<{ ok: boolean; error?: string }> {
    const supabase = isSupabaseConfigured ? await getSupabase() : null;
    if (!supabase) return { ok: false, error: 'Reporting isn’t available offline.' };
    const { error } = await supabase.from('report_flags').insert({ report_id: reportId, reason });
    if (!error) return { ok: true };
    if (error.code === '23505') return { ok: false, error: 'You already reported this one.' };
    if (/relation .*report_flags|schema cache/i.test(error.message)) return { ok: false, error: 'Reporting isn’t set up yet.' };
    return { ok: false, error: 'Couldn’t send that. Try again.' };
  },

  /** The signed-in driver's personal referral code (null if the promo SQL isn't installed or they're a guest). */
  async getMyReferralCode(): Promise<string | null> {
    const summary = await this.getReferralSummary();
    return summary?.code ?? null;
  },

  async getReferralSummary(): Promise<{ code: string; pending: number; owed: number; paid: number; slotsLeft: number } | null> {
    const supabase = isSupabaseConfigured ? await getSupabase() : null;
    if (!supabase) return null;
    const { data, error } = await supabase.rpc('my_referral_summary');
    const row = Array.isArray(data) ? data[0] : data;
    if (error || !row?.code) return null;
    return { code: row.code, pending: row.pending, owed: row.owed, paid: row.paid, slotsLeft: row.slots_left };
  },

  /** Attach a new driver to the friend whose link they came from. Returns the server's verdict, or 'error'. */
  async claimReferral(code: string): Promise<'ok' | 'invalid' | 'self' | 'not_new' | 'already' | 'error'> {
    const supabase = isSupabaseConfigured ? await getSupabase() : null;
    if (!supabase) return 'error';
    const { data, error } = await supabase.rpc('claim_referral', { p_code: code });
    if (error || typeof data !== 'string') return 'error';
    return data as 'ok' | 'invalid' | 'self' | 'not_new' | 'already';
  },

  /**
   * Submits a user suggestion for a new CNG or EV station.
   */
  async addStationSuggestion(
    suggestion: Omit<StationSuggestion, 'id' | 'createdAt' | 'status'>
  ): Promise<StationSuggestion> {
    const newSuggestion: StationSuggestion = {
      id: `suggestion-${Date.now()}`,
      ...suggestion,
      status: 'pending',
      createdAt: new Date().toISOString(),
    };

    const supabase = isSupabaseConfigured ? await getSupabase() : null;

    if (supabase) {
      try {
        const { error } = await supabase.from('station_suggestions').insert({
          id: newSuggestion.id,
          name: newSuggestion.name,
          address: newSuggestion.address,
          station_type: newSuggestion.stationType,
          city: newSuggestion.city,
          state: newSuggestion.state,
          operator: newSuggestion.operator,
          notes: newSuggestion.notes,
          photo: newSuggestion.photo,
          status: newSuggestion.status,
          submitted_by: newSuggestion.submittedBy,
        });
        if (error) {
          console.error('Supabase station_suggestions insert failed:', error.message);
        }
      } catch (err) {
        console.error('API Service addStationSuggestion Supabase exception, using local fallback:', err);
      }
    }

    // Always keep a local copy too, so a driver can see their own pending
    // suggestions even before a backend reviewer approves them.
    const suggestionsKey = 'gasfinder_suggestions_v1';
    let existing: StationSuggestion[] = [];
    const raw = getStorageItem(suggestionsKey);
    if (raw) {
      try {
        existing = JSON.parse(raw);
      } catch {
        existing = [];
      }
    }
    existing.unshift(newSuggestion);
    setStorageItem(suggestionsKey, JSON.stringify(existing));

    return newSuggestion;
  },

  /**
   * Adds a comment to a station's group discussion thread.
   */
  async addStationComment(
    stationId: string,
    comment: { author: string; authorAvatar: string; content: string }
  ): Promise<GasStation[]> {
    const newComment: CommentItem = {
      id: `st-c-${Date.now()}`,
      author: comment.author,
      authorAvatar: comment.authorAvatar,
      timeAgo: 'Just now',
      content: comment.content,
    };

    const currentStations = getLocalStations();
    const updatedLocalStations = currentStations.map((st) =>
      st.id === stationId
        ? { ...st, stationComments: [newComment, ...(st.stationComments || [])] }
        : st
    );
    saveLocalStations(updatedLocalStations);

    const supabase = isSupabaseConfigured ? await getSupabase() : null;

    if (supabase) {
      try {
        const { error } = await supabase.from('station_comments').insert({
          id: newComment.id,
          station_id: stationId,
          author: comment.author,
          author_avatar: comment.authorAvatar,
          content: comment.content,
        });
        if (error) {
          console.error('Supabase station_comments insert failed:', error.message);
        } else {
          const freshStations = await this.fetchStations();
          if (freshStations && freshStations.length > 0) {
            saveLocalStations(freshStations);
            return freshStations;
          }
        }
      } catch (err) {
        console.error('API Service addStationComment Supabase exception, using local cache:', err);
      }
    }

    return updatedLocalStations;
  },

  /**
   * Adds a comment to a community post's discussion thread.
   */
  async addPostComment(
    postId: string,
    comment: { author: string; authorAvatar: string; content: string },
    userKey?: string
  ): Promise<CommunityPost[]> {
    const newComment: CommentItem = {
      id: `post-c-${Date.now()}`,
      author: comment.author,
      authorAvatar: comment.authorAvatar,
      timeAgo: 'Just now',
      content: comment.content,
    };

    const currentPosts = getLocalPosts();
    const updatedLocalPosts = currentPosts.map((p) =>
      p.id === postId
        ? { ...p, comments: [...(p.comments || []), newComment], repliesCount: (p.repliesCount || 0) + 1 }
        : p
    );
    saveLocalPosts(updatedLocalPosts);

    const supabase = isSupabaseConfigured ? await getSupabase() : null;

    if (supabase) {
      try {
        const { error } = await supabase.from('post_comments').insert({
          id: newComment.id,
          post_id: postId,
          author: comment.author,
          author_avatar: comment.authorAvatar,
          content: comment.content,
        });
        if (error) {
          console.error('Supabase post_comments insert failed:', error.message);
        } else {
          const freshPosts = await this.fetchPosts(userKey);
          if (freshPosts && freshPosts.length > 0) {
            saveLocalPosts(freshPosts);
            return freshPosts;
          }
        }
      } catch (err) {
        console.error('API Service addPostComment Supabase exception, using local cache:', err);
      }
    }

    return updatedLocalPosts;
  },

  /**
   * Toggles the signed-in driver's like on a community post. Backed by a
   * SECURITY DEFINER RPC that derives identity from auth.uid() server-side
   * (not a client-supplied parameter) — a client can't fabricate someone
   * else's like or inflate the count directly. Requires a real session;
   * returns null (caller falls back to its own optimistic toggle) otherwise.
   */
  async togglePostLike(postId: string): Promise<{ liked: boolean; likeCount: number } | null> {
    const supabase = isSupabaseConfigured ? await getSupabase() : null;
    if (supabase) {
      try {
        const { data, error } = await supabase
          .rpc('toggle_post_like', { p_post_id: postId })
          .single();
        if (error) {
          console.error('Supabase toggle_post_like rpc failed:', error.message);
          return null;
        }
        return data ? { liked: Boolean((data as any).liked), likeCount: Number((data as any).like_count) } : null;
      } catch (err) {
        console.error('API Service togglePostLike Supabase exception:', err);
        return null;
      }
    }

    // No backend configured: caller falls back to its own optimistic toggle.
    return null;
  },

  /**
   * Fetch the ranked driver leaderboard via the `get_leaderboard` RPC — it
   * returns only the safe, genuinely-public columns (no email/phone). See
   * supabase/fix-public-profiles-security-definer-view.sql: the underlying
   * `profiles` table is no longer publicly readable at all.
   * Returns [] when the backend isn't configured or no driver has points yet
   * — there is no seed/mock fallback.
   */
  async fetchLeaderboard(): Promise<LeaderboardDriver[]> {
    const supabase = isSupabaseConfigured ? await getSupabase() : null;
    if (!supabase) return [];
    try {
      const { data, error } = await supabase.rpc('get_leaderboard', { p_limit: 100 });
      if (error || !data) {
        console.error('Supabase fetchLeaderboard failed:', error?.message);
        return [];
      }
      return buildLeaderboard(data as LeaderboardProfileRow[]);
    } catch (err) {
      console.error('API Service fetchLeaderboard exception:', err);
      return [];
    }
  },
};
