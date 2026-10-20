/**
 * Everything about how the fish looks, in body lengths (BL: snout to caudal peduncle). Body
 * coordinate `u` runs from 0 at the snout to 1 at the peduncle; the caudal fin continues past 1.
 * Colours are sRGB hex.
 */
export interface FishAppearance {
  /** Where the sim position sits along the body (u); the model pivots and banks about it. */
  readonly pivot: number;

  readonly body: {
    /** Largest half-height and half-width of a cross-section. */
    readonly halfHeight: number;
    readonly halfWidth: number;
    /** u of the deepest point; the head rounds off in front of it. */
    readonly deepestAt: number;
    /** Peduncle size as a fraction of the largest cross-section. */
    readonly peduncleHeight: number;
    readonly peduncleWidth: number;
  };

  readonly colors: {
    readonly head: number;
    readonly back: number;
    readonly flank: number;
    readonly belly: number;
    /** Fin colour at the base, deepening toward `finEdge` near the rim. */
    readonly finBase: number;
    readonly finEdge: number;
    readonly pectoral: number;
    readonly eye: number;
    readonly iris: number;
  };

  /** Halfmoon caudal: a fan around the peduncle, angles in degrees from straight back. */
  readonly caudal: {
    readonly radius: number;
    readonly spreadUp: number;
    readonly spreadDown: number;
  };
  readonly dorsal: {
    readonly from: number;
    readonly to: number;
    readonly lengthFront: number;
    readonly lengthBack: number;
  };
  readonly anal: {
    readonly from: number;
    readonly to: number;
    readonly lengthFront: number;
    readonly lengthBack: number;
  };
  readonly pelvic: { readonly at: number; readonly length: number; readonly width: number };
  readonly pectoral: { readonly at: number; readonly length: number };
  readonly eye: { readonly at: number; readonly radius: number };

  /** Fin opacity at the base and at the rim. */
  readonly finAlphaBase: number;
  readonly finAlphaEdge: number;
}

export const DEFAULT_FISH_APPEARANCE: FishAppearance = {
  pivot: 0.4,
  body: {
    halfHeight: 0.145,
    halfWidth: 0.068,
    deepestAt: 0.4,
    peduncleHeight: 0.3,
    peduncleWidth: 0.28,
  },
  colors: {
    head: 0x14245a,
    back: 0x0a1a55,
    flank: 0x1c3fa6,
    belly: 0x2a56a0,
    finBase: 0x1a3596,
    finEdge: 0xc8142a,
    pectoral: 0x9fb8e6,
    eye: 0x050608,
    iris: 0x1c2a4a,
  },
  caudal: { radius: 0.64, spreadUp: 78, spreadDown: 84 },
  dorsal: { from: 0.48, to: 1.02, lengthFront: 0.2, lengthBack: 0.5 },
  anal: { from: 0.38, to: 1.02, lengthFront: 0.2, lengthBack: 0.55 },
  pelvic: { at: 0.27, length: 0.4, width: 0.07 },
  pectoral: { at: 0.24, length: 0.13 },
  eye: { at: 0.09, radius: 0.036 },
  finAlphaBase: 0.78,
  finAlphaEdge: 0.28,
};
