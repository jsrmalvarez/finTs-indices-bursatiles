import type { DailyBar } from './types';

/** Periodo en el que el cierre está a N% o más por debajo del ATH vigente. */
export interface DrawdownZone {
  /** Primera sesión del periodo (inclusive). */
  start: string;
  /** Última sesión del periodo (inclusive). */
  end: string;
  /** Nivel ATH*(1-N/100) que delimita la zona de pérdida. */
  threshold: number;
}

/** Punto donde se marca un nuevo máximo histórico (ATH). */
export interface AthPoint {
  date: string;
  close: number;
}

/**
 * Calcula franjas de drawdown desde máximos históricos.
 *
 * Mientras el ATH vigente es A, el umbral es A * (1 - nPercent/100).
 * Una zona empieza en la primera sesión con cierre <= umbral y termina
 * en la última sesión aún bajo el umbral, al recuperarse por encima o
 * al marcarse un nuevo ATH.
 */
export function computeDrawdownZones(
  bars: DailyBar[],
  nPercent: number,
): DrawdownZone[] {
  if (bars.length === 0 || !Number.isFinite(nPercent) || nPercent <= 0) {
    return [];
  }

  const zones: DrawdownZone[] = [];
  let ath = Number.NEGATIVE_INFINITY;
  let zoneStart: string | null = null;
  let zoneThreshold: number | null = null;

  const closeOpenZone = (endDate: string): void => {
    if (zoneStart !== null && zoneThreshold !== null) {
      zones.push({ start: zoneStart, end: endDate, threshold: zoneThreshold });
      zoneStart = null;
      zoneThreshold = null;
    }
  };

  for (let i = 0; i < bars.length; i += 1) {
    const bar = bars[i]!;
    const prevDate = i > 0 ? bars[i - 1]!.date : bar.date;

    if (bar.close > ath) {
      if (zoneStart !== null) {
        closeOpenZone(prevDate);
      }
      ath = bar.close;
      continue;
    }

    const threshold = ath * (1 - nPercent / 100);
    if (bar.close <= threshold) {
      if (zoneStart === null) {
        zoneStart = bar.date;
        zoneThreshold = threshold;
      }
    } else if (zoneStart !== null) {
      closeOpenZone(prevDate);
    }
  }

  if (zoneStart !== null) {
    closeOpenZone(bars[bars.length - 1]!.date);
  }

  return zones;
}

/** Devuelve la secuencia de nuevos máximos históricos. */
export function computeAthPoints(bars: DailyBar[]): AthPoint[] {
  const points: AthPoint[] = [];
  let ath = Number.NEGATIVE_INFINITY;
  for (const bar of bars) {
    if (bar.close > ath) {
      ath = bar.close;
      points.push({ date: bar.date, close: bar.close });
    }
  }
  return points;
}

/** Sustituye `{n}` en la plantilla del tooltip. */
export function formatDrawdownTooltip(template: string, nPercent: number): string {
  return template.replaceAll('{n}', String(nPercent));
}

/** Cuenta sesiones cuya fecha cae dentro de alguna zona (inclusive). */
export function countDrawdownSessions(
  bars: DailyBar[],
  zones: DrawdownZone[],
): number {
  if (bars.length === 0 || zones.length === 0) {
    return 0;
  }

  let count = 0;
  let zoneIndex = 0;

  for (const bar of bars) {
    while (zoneIndex < zones.length && bar.date > zones[zoneIndex]!.end) {
      zoneIndex += 1;
    }
    const zone = zones[zoneIndex];
    if (zone && bar.date >= zone.start && bar.date <= zone.end) {
      count += 1;
    }
  }

  return count;
}

export interface DrawdownSessionStats {
  inZones: number;
  total: number;
  /** Entero 0–100. */
  percentOfTime: number;
}

export function computeDrawdownSessionStats(
  bars: DailyBar[],
  zones: DrawdownZone[],
): DrawdownSessionStats {
  const total = bars.length;
  const inZones = countDrawdownSessions(bars, zones);
  const percentOfTime = total === 0 ? 0 : Math.round((100 * inZones) / total);
  return { inZones, total, percentOfTime };
}

/** Sustituye `{count}` y `{pct}` en la plantilla de sesiones (enteros). */
export function formatDrawdownSessionsStat(
  template: string,
  stats: DrawdownSessionStats,
): string {
  return template
    .replaceAll('{count}', String(stats.inZones))
    .replaceAll('{pct}', String(stats.percentOfTime));
}
