/**
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at

 * http://www.apache.org/licenses/LICENSE-2.0

 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/**
 * Timeframe-independent drawing helpers.
 *
 * klinecharts places an overlay point by its `timestamp` when it falls inside the
 * loaded data, but points drawn in the empty area to the right of the last bar
 * (or left of the first one) only carry a `dataIndex`. A bar index means a different
 * amount of time on every timeframe, so those drawings stretch when the period
 * changes. Here every point is stored as an absolute time (extrapolated with the
 * period length when outside the data) and converted back for the data that is
 * currently loaded.
 */

import { KLineData } from 'klinecharts'
import { Period } from './types'

/** Overlays created by the app itself (strategy/replay markers) are not user drawings. */
export const TRANSIENT_OVERLAY_ID = /^(strategy_|replay_|compare_|alert_)/

export function periodToMs (period: Period): number {
  const m = period.multiplier || 1
  switch (period.timespan) {
    case 'second': return m * 1000
    case 'minute': return m * 60 * 1000
    case 'hour': return m * 60 * 60 * 1000
    case 'day': return m * 24 * 60 * 60 * 1000
    case 'week': return m * 7 * 24 * 60 * 60 * 1000
    case 'month': return m * 30 * 24 * 60 * 60 * 1000
    case 'year': return m * 365 * 24 * 60 * 60 * 1000
    default: return m * 60 * 1000
  }
}

export function getChartStore (widget: any): any {
  return widget?.getChartStore?.() ?? widget?._chartStore ?? null
}

export function getOverlayInstances (widget: any): any[] {
  return getChartStore(widget)?.getOverlayStore?.()?.getInstances?.() ?? []
}

export function findOverlay (widget: any, id: string): any {
  return getOverlayInstances(widget).find((o: any) => o.id === id)
}

export interface StoredPoint { timestamp?: number, value?: number }

/** Current chart point → absolute time. */
export function toStoredPoint (point: any, dataList: KLineData[], periodMs: number): StoredPoint {
  const value = point?.value
  if (typeof point?.timestamp === 'number') return { timestamp: point.timestamp, value }
  const n = dataList.length
  const idx = point?.dataIndex
  if (typeof idx === 'number' && n > 0) {
    const first = dataList[0].timestamp
    const last = dataList[n - 1].timestamp
    if (idx >= n - 1) return { timestamp: last + Math.round(idx - (n - 1)) * periodMs, value }
    if (idx <= 0) return { timestamp: first + Math.round(idx) * periodMs, value }
    return { timestamp: dataList[Math.round(idx)].timestamp, value }
  }
  return { value }
}

/** Absolute time → point usable with the data currently loaded. */
export function toChartPoint (point: StoredPoint, dataList: KLineData[], periodMs: number): any {
  const n = dataList.length
  const ts = point?.timestamp
  if (typeof ts !== 'number' || n === 0) return { ...point }
  const first = dataList[0].timestamp
  const last = dataList[n - 1].timestamp
  if (ts > last) return { dataIndex: (n - 1) + Math.round((ts - last) / periodMs), value: point.value }
  if (ts < first) return { dataIndex: Math.round((ts - first) / periodMs), value: point.value }
  return { timestamp: ts, value: point.value }
}

export function serializeOverlay (o: any, dataList: KLineData[], periodMs: number): any {
  return {
    name: o.name,
    id: o.id,
    groupId: o.groupId,
    lock: o.lock,
    visible: o.visible !== false,
    mode: o.mode,
    points: (o.points ?? []).map((p: any) => toStoredPoint(p, dataList, periodMs)),
    styles: o.styles,
    extendData: o.extendData
  }
}

/** Identity of an overlay's current geometry (used to detect untouched drawings). */
export function pointsKey (points: any[]): string {
  return JSON.stringify((points ?? []).map((p: any) => [typeof p.timestamp === 'number' ? p.timestamp : `i${p.dataIndex}`, p.value]))
}

/**
 * `loaded` maps overlay id -> geometry right after it was recreated + the exact stored points.
 * Untouched drawings keep their stored points, so switching timeframes never shifts them.
 */
export type LoadedDrawingCache = Map<string, { key: string, points: StoredPoint[] }>

export function serializeOverlays (widget: any, period: Period, loaded?: LoadedDrawingCache): any[] {
  const dataList: KLineData[] = widget?.getDataList?.() ?? []
  const periodMs = periodToMs(period)
  return getOverlayInstances(widget)
    .filter((o: any) => !TRANSIENT_OVERLAY_ID.test(String(o.id)))
    .filter((o: any) => !o.isDrawing?.())
    .map((o: any) => {
      const drawing = serializeOverlay(o, dataList, periodMs)
      const cached = loaded?.get(o.id)
      if (cached && cached.key === pointsKey(o.points)) drawing.points = cached.points
      return drawing
    })
}

export function toOverlayConfig (drawing: any, dataList: KLineData[], periodMs: number): any {
  return {
    ...drawing,
    points: (drawing.points ?? []).map((p: StoredPoint) => toChartPoint(p, dataList, periodMs))
  }
}

/** Puts every price axis back on automatic scaling (undoes manual axis drags). */
export function resetAxesAuto (widget: any): void {
  const panes: any[] = widget?._drawPanes ?? []
  panes.forEach(pane => {
    try { pane.getAxisComponent?.()?.setAutoCalcTickFlag?.(true) } catch { /* ignore */ }
  })
}
