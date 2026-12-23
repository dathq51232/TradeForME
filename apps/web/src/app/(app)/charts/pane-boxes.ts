// Pale boxes behind an indicator's own line (its `boxes`: { from, to, low, high, color }), such as the double tops
// and bottoms on the RSI. The library has no such series, so they are drawn by a primitive on the indicator's line.
import type { IChartApi, IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesApi, ISeriesPrimitive, SeriesAttachedParameter, SeriesType, Time, UTCTimestamp } from "lightweight-charts";

/** from, to: times of the first and the last bar in the box; low, high: in the indicator's values; color: #rrggbb */
export type PaneBox = { from: number; to: number; low: number; high: number; color: string };

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
export const asBoxes = (list: unknown): PaneBox[] => (Array.isArray(list) ? (list as PaneBox[]) : [])
  .filter((b) => b && num(b.from) && num(b.to) && num(b.low) && num(b.high) && /^#[0-9a-f]{6}$/i.test(b.color));

export class PaneBoxes implements ISeriesPrimitive<Time> {
  private chart: IChartApi | null = null;
  private series: ISeriesApi<SeriesType> | null = null;
  private readonly views: IPrimitivePaneView[];

  constructor(private readonly boxes: PaneBox[]) {
    const renderer: IPrimitivePaneRenderer = {
      draw: (target) => target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
        const chart = this.chart, series = this.series;
        if (!chart || !series) return;
        const scale = chart.timeScale(), half = scale.options().barSpacing / 2;
        ctx.save();
        ctx.lineWidth = 1;
        for (const b of this.boxes) {
          const x1 = scale.timeToCoordinate(b.from as UTCTimestamp), x2 = scale.timeToCoordinate(b.to as UTCTimestamp);
          const y1 = series.priceToCoordinate(b.high), y2 = series.priceToCoordinate(b.low);
          if (x1 == null || x2 == null || y1 == null || y2 == null || x2 + half < 0 || x1 - half > mediaSize.width) continue;
          const x = Math.round(x1 - half) + 0.5, y = Math.round(y1) + 0.5;
          const w = Math.max(3, Math.round(x2 - x1 + 2 * half)), h = Math.max(3, Math.round(y2 - y1));
          ctx.fillStyle = `${b.color}33`;
          ctx.fillRect(x, y, w, h);
          ctx.strokeStyle = `${b.color}99`;
          ctx.strokeRect(x, y, w, h);
        }
        ctx.restore();
      }),
    };
    this.views = [{ zOrder: () => "bottom", renderer: () => renderer }];
  }
  attached(p: SeriesAttachedParameter<Time>) { this.chart = p.chart as IChartApi; this.series = p.series as ISeriesApi<SeriesType>; }
  detached() { this.chart = this.series = null; }
  paneViews() { return this.views; }
}
