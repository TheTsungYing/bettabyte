/** `EXT_disjoint_timer_query_webgl2`, which lib.dom does not type. */
interface TimerQueryExt {
  readonly TIME_ELAPSED_EXT: number;
  readonly GPU_DISJOINT_EXT: number;
}

/**
 * Measures how long the GPU spends drawing each frame, for checking an effect's cost in the
 * debug panel (ADR 0004). Results arrive a frame or more late, so a few queries are kept in
 * flight. Browsers may withhold the extension; `supported` then stays false.
 */
export interface GpuTimer {
  readonly supported: boolean;
  /** Smoothed GPU time per frame (ms); NaN until the first result. */
  readonly ms: number;
  begin(): void;
  end(): void;
  dispose(): void;
}

const IN_FLIGHT = 4;
/** Weight of each new sample in the smoothed value. */
const SMOOTHING = 0.1;

export function createGpuTimer(gl: WebGLRenderingContext | WebGL2RenderingContext): GpuTimer {
  const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as TimerQueryExt | null;
  const gl2 = 'createQuery' in gl ? gl : null;
  if (!ext || !gl2) {
    return { supported: false, ms: Number.NaN, begin() {}, end() {}, dispose() {} };
  }

  const free: WebGLQuery[] = [];
  const pending: WebGLQuery[] = [];
  let active: WebGLQuery | null = null;
  let ms = Number.NaN;

  function collect(): void {
    // A disjoint event (power state change, context loss) spoils every query in flight.
    const disjoint = Boolean(gl2?.getParameter(ext?.GPU_DISJOINT_EXT ?? 0));
    while (pending.length > 0) {
      const query = pending[0] as WebGLQuery;
      if (!gl2?.getQueryParameter(query, gl2.QUERY_RESULT_AVAILABLE)) break;
      pending.shift();
      if (!disjoint) {
        const sample = (gl2.getQueryParameter(query, gl2.QUERY_RESULT) as number) / 1e6;
        ms = Number.isNaN(ms) ? sample : ms + (sample - ms) * SMOOTHING;
      }
      free.push(query);
    }
  }

  return {
    supported: true,
    get ms() {
      return ms;
    },
    begin() {
      collect();
      if (active || pending.length >= IN_FLIGHT) return;
      active = free.pop() ?? gl2.createQuery();
      gl2.beginQuery(ext.TIME_ELAPSED_EXT, active);
    },
    end() {
      if (!active) return;
      gl2.endQuery(ext.TIME_ELAPSED_EXT);
      pending.push(active);
      active = null;
    },
    dispose() {
      for (const query of [...free, ...pending]) gl2.deleteQuery(query);
      free.length = 0;
      pending.length = 0;
    },
  };
}
