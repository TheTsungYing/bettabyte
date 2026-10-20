// Typecheck canary for src/sim/tsconfig.json: if a dependency's types ever pull the DOM lib
// back into the sim program, this directive becomes unused and `npm run typecheck` fails.
// @ts-expect-error `window` must not exist in src/sim.
export type NoDomGuard = typeof window;
