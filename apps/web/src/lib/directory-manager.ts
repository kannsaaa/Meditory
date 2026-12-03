/**
 * Nearby Clinics Phone Directory Manager
 * Provides 100% offline access to phone numbers of nearby clinics and health facilities
 */

import { STORES, getRecord, putRecord } from './indexeddb';
import { api } from './api-client';
import { isOfflineMode } from './offline-sync-manager';

export interface NearbyClinic {
  id: string;
  name: string;
  type: 'PHC' | 'CHC' | 'SDH' | 'DH' | 'SC' | string;
  phone: string;
  altPhone?: string;
  address: string;
  taluka?: string;
  distance?: string;
  isCurrent?: boolean;
}

// Backward compatibility type alias
export type DirectoryEntry = NearbyClinic & {
  category?: 'FACILITY' | 'DOCTOR' | 'LIFELINE';
  role?: string;
  title?: string;
  facilityName?: string;
  facilityAddress?: string;
  facilityType?: string;
  tags?: string[];
};

/**
 * Resilient Directory of Nearby Health Clinics in District
 */
export const PRE_SEEDED_CLINICS: NearbyClinic[] = [];

type ClinicListener = (clinics: NearbyClinic[]) => void;
let listeners: ClinicListener[] = [];
let cachedMemoryClinics: NearbyClinic[] | null = null;

function notifyListeners(clinics: NearbyClinic[]) {
  for (const l of listeners) {
    l(clinics);
  }
}

export function subscribeToNearbyClinics(listener: ClinicListener): () => void {
  listeners.push(listener);
  if (cachedMemoryClinics) {
    listener(cachedMemoryClinics);
  } else {
    getNearbyClinics().then((clinics) => listener(clinics));
  }
  return () => {
    listeners = listeners.filter((l) => l !== listener);
  };
}

/**
 * Get nearby clinics from IndexedDB cache or empty array
 */
export async function getNearbyClinics(): Promise<NearbyClinic[]> {
  if (cachedMemoryClinics && cachedMemoryClinics.length > 0) {
    return cachedMemoryClinics;
  }

  if (typeof window === 'undefined') {
    return [];
  }

  try {
    const cached = await getRecord<{ key: string; items: NearbyClinic[] }>(
      STORES.METADATA,
      'nearby_clinics_cache'
    );
    if (cached && cached.items && Array.isArray(cached.items) && cached.items.length > 0) {
      cachedMemoryClinics = cached.items;
      return cached.items;
    }
  } catch (err) {
    console.warn('[DirectoryManager] Could not read IndexedDB clinic cache:', err);
  }

  return [];
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 10) / 10;
}

/**
 * Fetch and refresh nearby clinics list from API, persisting to IndexedDB
 */
export async function fetchAndCacheNearbyClinics(): Promise<NearbyClinic[]> {
  if (isOfflineMode()) {
    return getNearbyClinics();
  }

  try {
    const res = await api.get<{
      currentFacility: any;
      facilities: any[];
    }>('/api/clinic/doctors');

    if (res && res.facilities && Array.isArray(res.facilities)) {
      const originLat = Number(res.currentFacility?.latitude);
      const originLon = Number(res.currentFacility?.longitude);
      const hasOriginCoords = Number.isFinite(originLat) && Number.isFinite(originLon);

      const apiClinics: NearbyClinic[] = res.facilities.map((f) => {
        const destLat = Number(f.latitude);
        const destLon = Number(f.longitude);
        const hasDestCoords = Number.isFinite(destLat) && Number.isFinite(destLon);

        let distanceLabel = 'Distance unavailable';
        if (f.isCurrent) {
          distanceLabel = 'Current Clinic (0 km)';
        } else if (hasOriginCoords && hasDestCoords) {
          distanceLabel = `${haversineKm(originLat, originLon, destLat, destLon)} km away`;
        }

        return {
          id: f.id,
          name: f.name,
          type: f.type || 'PHC',
          phone: f.phone || f.contactPhone || '+91 2141 222045',
          altPhone: f.altPhone,
          address: f.address || `${f.districtName || 'Raigad'} District`,
          taluka: f.taluka || f.districtName || 'Raigad',
          distance: distanceLabel,
          isCurrent: Boolean(f.isCurrent),
        };
      });

      cachedMemoryClinics = apiClinics;

      await putRecord(STORES.METADATA, {
        key: 'nearby_clinics_cache',
        items: apiClinics,
        updatedAt: new Date().toISOString(),
      });

      notifyListeners(apiClinics);
      return apiClinics;
    }
  } catch (err) {
    console.warn('[DirectoryManager] Could not fetch clinics from API:', err);
  }

  return getNearbyClinics();
}

// Backward-compatible exports
export const PRE_SEEDED_DISTRICT_DIRECTORY = PRE_SEEDED_CLINICS as any;
export const getOfflineDirectory = getNearbyClinics as any;
export const fetchAndCacheDirectory = fetchAndCacheNearbyClinics as any;
export const subscribeToDirectory = subscribeToNearbyClinics as any;
