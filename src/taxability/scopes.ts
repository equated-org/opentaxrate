import { selfCollected } from "./self-collected.js";

/**
 * The rule keys a tax answers to after its own exact key (taxes.scopes).
 * A general part: its state's broad keys, in precedence order. A separate
 * tax: shared separate-tax keys of its own state ("CA:additional:lodging"),
 * so one rule can serve many taxes. Shared by ingest, the loader and
 * offline fixtures.
 */

/** Broad US rule keys in precedence order. Self-collected cities never
 * inherit state-administered policy. */
export function broadScopes(state: string, part: string, statewide: boolean): string[] {
  const layer = statewide ? "state" : "local";
  const administered = statewide || !selfCollected(state, part);
  return [`${state}:${layer}`, ...(administered ? [`${state}:administered`] : []), state];
}

/** A general part's reviewed restriction may remove broad keys, never
 * reorder, duplicate or introduce another state's keys or a separate tax's.
 * An empty list requires an exact rule. */
export function checkedScopes(state: string, type: string, code: string, scopes?: string[]): string[] {
  const allowed = broadScopes(state, `${type}:${code}`, type === "45");
  if (scopes === undefined) return allowed;
  if (type === "45" && scopes[0] !== allowed[0]) throw Error(`Missing state scope for ${state}:${type}:${code}`);
  let start = 0;
  for (const scope of scopes) {
    const index = allowed.indexOf(scope, start);
    if (index < 0) throw Error(`Invalid tax scope ${scope} for ${state}:${type}:${code}`);
    start = index + 1;
  }
  return scopes;
}

/** A separate tax's shared keys: its own state's separate-tax keys, never
 * its own key (always asked first) or one listed twice. */
export function checkedSharedScopes(tax: string, scopes: string[]): string[] {
  const prefix = `${tax.slice(0, 2)}:additional:`;
  for (const [i, scope] of scopes.entries())
    if (!scope.startsWith(prefix) || scope === tax || scopes.indexOf(scope) !== i) throw Error(`Invalid tax scope ${scope} for ${tax}`);
  return scopes;
}
