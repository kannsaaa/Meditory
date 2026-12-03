export interface IlrReadingEntry {
  id: string;
  ilr1Temp: number;
  ilr2Temp: number;
  freezerTemp: number;
  recordedAt: string;
  recordedBy: string;
  shiftLabel: string;
  notes?: string;
}

export interface IlrLogState {
  facilityId: string;
  latest: IlrReadingEntry | null;
  history: IlrReadingEntry[];
}

export const ILR_UPDATED_EVENT = 'meditory:ilr-updated';

function getStorageKey(facilityId: string): string {
  return `meditory_ilr_log_${facilityId}`;
}

export function getCurrentShiftLabel(now: Date = new Date()): string {
  const hour = now.getHours();
  if (hour >= 6 && hour < 14) return 'Morning Shift (06:00–14:00)';
  if (hour >= 14 && hour < 22) return 'Afternoon Shift (14:00–22:00)';
  return 'Night Shift (22:00–06:00)';
}

export function isIlrTempWithinRange(temp: number): boolean {
  return Number.isFinite(temp) && temp >= 2.0 && temp <= 8.0;
}

export function isFreezerTempWithinRange(temp: number): boolean {
  return Number.isFinite(temp) && temp >= -25.0 && temp <= -15.0;
}

export function formatTempC(temp: number): string {
  const fixed = temp.toFixed(1);
  return temp > 0 ? `+${fixed}°C` : `${fixed}°C`;
}

export function hasExcursion(entry: IlrReadingEntry): boolean {
  return (
    !isIlrTempWithinRange(entry.ilr1Temp) ||
    !isIlrTempWithinRange(entry.ilr2Temp) ||
    !isFreezerTempWithinRange(entry.freezerTemp)
  );
}

export function getIlrLogState(facilityId?: string | null): IlrLogState | null {
  if (typeof window === 'undefined' || !facilityId) return null;
  try {
    const raw = localStorage.getItem(getStorageKey(facilityId));
    if (!raw) {
      return { facilityId, latest: null, history: [] };
    }
    const parsed = JSON.parse(raw) as IlrLogState;
    if (!parsed || parsed.facilityId !== facilityId) {
      return { facilityId, latest: null, history: [] };
    }
    const history = Array.isArray(parsed.history) ? parsed.history : [];
    return {
      facilityId,
      latest: parsed.latest || history[0] || null,
      history,
    };
  } catch {
    return { facilityId, latest: null, history: [] };
  }
}

export function saveIlrReading(params: {
  facilityId: string;
  ilr1Temp: number;
  ilr2Temp: number;
  freezerTemp: number;
  recordedBy: string;
  shiftLabel?: string;
  notes?: string;
}): IlrLogState {
  const now = new Date();
  const entry: IlrReadingEntry = {
    id: `ILR-${now.getTime()}`,
    ilr1Temp: Math.round(params.ilr1Temp * 10) / 10,
    ilr2Temp: Math.round(params.ilr2Temp * 10) / 10,
    freezerTemp: Math.round(params.freezerTemp * 10) / 10,
    recordedAt: now.toISOString(),
    recordedBy: params.recordedBy || 'Duty Medical Officer',
    shiftLabel: params.shiftLabel || getCurrentShiftLabel(now),
    notes: params.notes?.trim() || undefined,
  };

  const existing = getIlrLogState(params.facilityId);
  const history = [entry, ...(existing?.history || [])].slice(0, 30);
  const nextState: IlrLogState = {
    facilityId: params.facilityId,
    latest: entry,
    history,
  };

  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(getStorageKey(params.facilityId), JSON.stringify(nextState));
      window.dispatchEvent(new CustomEvent(ILR_UPDATED_EVENT, { detail: nextState }));
    } catch {
      // ignore storage quota errors
    }
  }

  return nextState;
}
