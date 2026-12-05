import type { AgentState, HcTerminal } from '../hc/types';

export const HERDR_SEEN_LABEL = 'herdr.seen';

export function parseSeenTurn(term: HcTerminal): number | undefined {
  const raw = term.labels?.[HERDR_SEEN_LABEL]?.trim();
  if (!raw || !/^\d+$/.test(raw)) {
    return undefined;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
}

/**
 * Computes the effective agent state matching Herdr.app's `herdr.seen` semantics:
 * - `done` means the agent finished a turn while the user wasn't looking.
 * - Once any Herdr client records `herdr.seen >= term.turn`, `done` becomes `idle`.
 * - Conversely, a live agent whose raw OSC 7501 state is `idle` with `term.turn > herdr.seen`
 *   (and `turn > 0`) finished while unseen and renders as `done` until looked at.
 */
export function getEffectiveAgentState(term: HcTerminal): AgentState {
  const raw = term.status?.state;
  if (!raw) {
    return 'idle';
  }
  if (raw === 'blocked' || raw === 'error' || raw === 'working') {
    return raw;
  }
  if (term.state !== 'live') {
    return 'idle';
  }

  const turn = typeof term.turn === 'number' && term.turn > 0 ? term.turn : 0;
  const seen = parseSeenTurn(term);

  if (raw === 'done') {
    return seen !== undefined && seen >= turn ? 'idle' : 'done';
  }

  if (raw === 'idle') {
    if (turn > 0 && (seen === undefined || seen < turn)) {
      return 'done';
    }
    return 'idle';
  }

  return raw;
}

/**
 * Returns the `herdr.seen` turn value that should be written when the user views/focuses
 * `term`, or `undefined` if no write is needed.
 */
export function getSeenTurnToWrite(term: HcTerminal): number | undefined {
  if (term.state !== 'live') {
    return undefined;
  }
  if (getEffectiveAgentState(term) !== 'done') {
    return undefined;
  }
  return typeof term.turn === 'number' && term.turn > 0 ? term.turn : 0;
}
