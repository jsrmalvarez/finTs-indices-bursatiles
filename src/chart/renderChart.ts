import {
  createChart,
  ColorType,
  CrosshairMode,
  type IChartApi,
  type ISeriesApi,
  type LineData,
  type Time,
} from 'lightweight-charts';
import type { AthPoint, DrawdownZone } from '../data/drawdowns';
import { formatClose } from '../data/process';
import type { DailyBar } from '../data/types';

export interface ChartHandle {
  update(bars: DailyBar[]): void;
  setZones(zones: DrawdownZone[]): void;
  setAthPoints(points: AthPoint[]): void;
  setAthVisible(visible: boolean): void;
  setZoneLabelsVisible(visible: boolean): void;
  setThresholdVisible(visible: boolean): void;
  destroy(): void;
}

const CHART_COLORS = {
  background: 'transparent',
  text: '#5c6670',
  grid: 'rgba(28, 36, 44, 0.06)',
  line: '#0f6e56',
  crosshair: '#1c242c',
  band: 'rgba(120, 128, 136, 0.28)',
  threshold: '#111111',
};

const MIN_TEXT_LABEL_WIDTH = 90;
const MIN_COMPACT_LABEL_WIDTH = 26;
const MIN_THRESHOLD_LABEL_WIDTH = 52;

function toLineData(bars: DailyBar[]): LineData[] {
  return bars.map((bar) => ({
    time: bar.date as Time,
    value: bar.close,
  }));
}

export function mountChart(
  container: HTMLElement,
  bandsLayer: HTMLElement,
  athLayer: HTMLElement,
  zoneLabelsLayer: HTMLElement,
): ChartHandle {
  // Capas dentro del contenedor del chart: mismas coordenadas que time/priceToCoordinate.
  container.style.position = 'relative';
  for (const layer of [bandsLayer, athLayer, zoneLabelsLayer]) {
    if (layer.parentElement !== container) {
      container.appendChild(layer);
    }
  }

  const chart: IChartApi = createChart(container, {
    autoSize: true,
    layout: {
      background: { type: ColorType.Solid, color: CHART_COLORS.background },
      textColor: CHART_COLORS.text,
      fontFamily: 'Lato, system-ui, sans-serif',
    },
    grid: {
      vertLines: { color: CHART_COLORS.grid },
      horzLines: { color: CHART_COLORS.grid },
    },
    crosshair: {
      mode: CrosshairMode.Magnet,
      vertLine: {
        color: CHART_COLORS.crosshair,
        labelBackgroundColor: CHART_COLORS.crosshair,
      },
      horzLine: {
        color: CHART_COLORS.crosshair,
        labelBackgroundColor: CHART_COLORS.crosshair,
      },
    },
    rightPriceScale: {
      borderVisible: false,
    },
    timeScale: {
      borderVisible: false,
      fixLeftEdge: true,
      fixRightEdge: true,
    },
    localization: {
      locale: 'es-ES',
      priceFormatter: (price: number) =>
        new Intl.NumberFormat('es-ES', {
          maximumFractionDigits: price >= 1000 ? 2 : 4,
        }).format(price),
    },
  });

  const series: ISeriesApi<'Line'> = chart.addLineSeries({
    color: CHART_COLORS.line,
    lineWidth: 2,
    priceLineVisible: false,
    lastValueVisible: false,
    crosshairMarkerVisible: true,
  });

  let zones: DrawdownZone[] = [];
  let athPoints: AthPoint[] = [];
  let athVisible = false;
  let zoneLabelsVisible = false;
  let thresholdVisible = false;
  let paintRaf = 0;

  const formatLabelDate = (iso: string): string => {
    const [y, m, d] = iso.split('-');
    if (!y || !m || !d) return iso;
    return `${d}/${m}/${y.slice(2)}`;
  };

  const inclusiveDays = (startIso: string, endIso: string): number => {
    const start = Date.parse(`${startIso}T00:00:00Z`);
    const end = Date.parse(`${endIso}T00:00:00Z`);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return 0;
    return Math.floor((end - start) / 86400000) + 1;
  };

  const paintZones = (): void => {
    const timeScale = chart.timeScale();
    const paneWidth = timeScale.width();
    const halfBar = (timeScale.options().barSpacing ?? 6) / 2;
    bandsLayer.replaceChildren();

    for (const zone of zones) {
      const raw1 = timeScale.timeToCoordinate(zone.start as Time);
      const raw2 = timeScale.timeToCoordinate(zone.end as Time);

      if (raw1 === null && raw2 === null) {
        continue;
      }
      const x1 = raw1 === null ? 0 : Number(raw1);
      const x2 = raw2 === null ? paneWidth : Number(raw2);

      const left = Math.min(x1, x2) - halfBar;
      const right = Math.max(x1, x2) + halfBar;
      const width = Math.max(right - left, 1);
      if (right < 0 || left > paneWidth) {
        continue;
      }

      const band = document.createElement('div');
      band.className = 'chart-band';
      band.style.left = `${left}px`;
      band.style.width = `${width}px`;
      band.style.background = CHART_COLORS.band;
      bandsLayer.appendChild(band);
    }

    if (!thresholdVisible) {
      return;
    }

    let lastThresholdTextRight = Number.NEGATIVE_INFINITY;
    let lastThresholdTextY = Number.NEGATIVE_INFINITY;

    for (const zone of zones) {
      const raw1 = timeScale.timeToCoordinate(zone.start as Time);
      const raw2 = timeScale.timeToCoordinate(zone.end as Time);
      if (raw1 === null && raw2 === null) continue;

      const x1 = raw1 === null ? 0 : Number(raw1);
      const x2 = raw2 === null ? paneWidth : Number(raw2);
      const left = Math.min(x1, x2) - halfBar;
      const right = Math.max(x1, x2) + halfBar;
      const width = Math.max(right - left, 1);
      if (right < 0 || left > paneWidth) continue;

      const rawY = series.priceToCoordinate(zone.threshold);
      if (rawY === null) continue;
      const y = Number(rawY);
      if (y < 0) continue;

      const thresholdLine = document.createElement('div');
      thresholdLine.className = 'chart-band-threshold';
      thresholdLine.style.left = `${left}px`;
      thresholdLine.style.width = `${width}px`;
      thresholdLine.style.top = `${y}px`;
      thresholdLine.style.borderTopColor = CHART_COLORS.threshold;

      const label = document.createElement('span');
      label.className = 'chart-band-threshold-label';
      const text = formatClose(zone.threshold);
      let compact = width < MIN_THRESHOLD_LABEL_WIDTH;
      const approxTextWidth = Math.min(88, Math.max(MIN_THRESHOLD_LABEL_WIDTH, text.length * 6.2));
      const textLeft = left + width / 2 - approxTextWidth / 2;
      const nearPrevious =
        Math.abs(y - lastThresholdTextY) < 14 && textLeft < lastThresholdTextRight + 6;
      if (!compact && nearPrevious) {
        compact = true;
      }

      if (compact) {
        label.classList.add('compact');
      } else {
        label.textContent = text;
        lastThresholdTextRight = textLeft + approxTextWidth;
        lastThresholdTextY = y;
      }

      thresholdLine.appendChild(label);
      bandsLayer.appendChild(thresholdLine);
    }
  };

  const paintZoneLabels = (): void => {
    zoneLabelsLayer.replaceChildren();
    if (!zoneLabelsVisible || zones.length === 0) return;

    const timeScale = chart.timeScale();
    const paneWidth = timeScale.width();
    const halfBar = (timeScale.options().barSpacing ?? 6) / 2;
    let lastTextRight = Number.NEGATIVE_INFINITY;

    for (const zone of zones) {
      const raw1 = timeScale.timeToCoordinate(zone.start as Time);
      const raw2 = timeScale.timeToCoordinate(zone.end as Time);
      if (raw1 === null && raw2 === null) continue;

      const x1 = raw1 === null ? 0 : Number(raw1);
      const x2 = raw2 === null ? paneWidth : Number(raw2);
      const left = Math.min(x1, x2) - halfBar;
      const right = Math.max(x1, x2) + halfBar;
      const spanWidth = Math.max(right - left, 1);
      if (right < 0 || left > paneWidth) continue;

      const label = document.createElement('div');
      label.className = 'zone-label';
      label.style.left = `${Math.max(left, 0)}px`;

      const duration = inclusiveDays(zone.start, zone.end);
      const text = `${formatLabelDate(zone.start)} - ${formatLabelDate(zone.end)} · ${duration}d`;
      let compact = spanWidth < MIN_TEXT_LABEL_WIDTH;

      if (!compact && left < lastTextRight + 6) {
        compact = true;
      }

      if (compact) {
        label.classList.add('compact');
        label.style.width = `${Math.max(MIN_COMPACT_LABEL_WIDTH, Math.min(34, spanWidth))}px`;
      } else {
        label.textContent = text;
        label.style.width = `${Math.min(220, Math.max(MIN_TEXT_LABEL_WIDTH, spanWidth))}px`;
        lastTextRight = left + Math.min(220, Math.max(MIN_TEXT_LABEL_WIDTH, spanWidth));
      }

      zoneLabelsLayer.appendChild(label);
    }
  };

  const paintAth = (): void => {
    athLayer.replaceChildren();
    if (!athVisible || athPoints.length === 0) return;

    const timeScale = chart.timeScale();
    const paneWidth = timeScale.width();
    let lastTextRight = Number.NEGATIVE_INFINITY;

    for (const point of athPoints) {
      const rawX = timeScale.timeToCoordinate(point.date as Time);
      const rawY = series.priceToCoordinate(point.close);
      if (rawX === null || rawY === null) continue;
      const x = Number(rawX);
      const y = Number(rawY);
      if (x < 0 || x > paneWidth || y < 0) continue;

      const marker = document.createElement('div');
      marker.className = 'ath-marker';
      // Punta de la flecha anclada exactamente al precio (x, y).
      marker.style.left = `${x}px`;
      marker.style.top = `${y}px`;

      const arrow = document.createElement('span');
      arrow.className = 'ath-arrow';
      marker.appendChild(arrow);

      const label = document.createElement('span');
      label.className = 'ath-label';
      const text = formatLabelDate(point.date);
      let compact = false;
      const textWidth = 74;
      const textLeft = x - textWidth / 2;
      if (textLeft < 0 || textLeft + textWidth > paneWidth || textLeft < lastTextRight + 6) {
        compact = true;
      }

      if (compact) {
        label.classList.add('compact');
      } else {
        label.textContent = text;
        lastTextRight = textLeft + textWidth;
      }

      marker.appendChild(label);
      athLayer.appendChild(marker);
    }
  };

  const repaintAll = (): void => {
    paintZones();
    paintAth();
    paintZoneLabels();
  };

  /** Doble rAF: la escala de precios se actualiza un frame después del zoom temporal. */
  const scheduleRepaint = (): void => {
    if (paintRaf !== 0) {
      cancelAnimationFrame(paintRaf);
    }
    paintRaf = requestAnimationFrame(() => {
      paintRaf = requestAnimationFrame(() => {
        paintRaf = 0;
        repaintAll();
      });
    });
  };

  chart.timeScale().subscribeVisibleLogicalRangeChange(() => {
    scheduleRepaint();
  });
  chart.timeScale().subscribeVisibleTimeRangeChange(() => {
    scheduleRepaint();
  });

  const resizeObserver = new ResizeObserver(() => {
    scheduleRepaint();
  });
  resizeObserver.observe(container);

  return {
    update(bars: DailyBar[]) {
      series.setData(toLineData(bars));
      chart.timeScale().fitContent();
      scheduleRepaint();
    },
    setZones(nextZones: DrawdownZone[]) {
      zones = nextZones;
      scheduleRepaint();
    },
    setAthPoints(points: AthPoint[]) {
      athPoints = points;
      scheduleRepaint();
    },
    setAthVisible(visible: boolean) {
      athVisible = visible;
      scheduleRepaint();
    },
    setZoneLabelsVisible(visible: boolean) {
      zoneLabelsVisible = visible;
      scheduleRepaint();
    },
    setThresholdVisible(visible: boolean) {
      thresholdVisible = visible;
      scheduleRepaint();
    },
    destroy() {
      if (paintRaf !== 0) {
        cancelAnimationFrame(paintRaf);
      }
      resizeObserver.disconnect();
      chart.remove();
      bandsLayer.replaceChildren();
      athLayer.replaceChildren();
      zoneLabelsLayer.replaceChildren();
    },
  };
}
