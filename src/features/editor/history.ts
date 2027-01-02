/**
 * Immutable undo/redo history stack for the interactive ChordLab song editor.
 */

export interface EditorHistory<T> {
  past: T[];
  present: T;
  future: T[];
}

export const MAX_HISTORY_STEPS = 50;

export function createHistory<T>(initial: T): EditorHistory<T> {
  return { past: [], present: initial, future: [] };
}

export function pushHistory<T>(
  history: EditorHistory<T>,
  next: T,
  maxSteps: number = MAX_HISTORY_STEPS,
): EditorHistory<T> {
  const past = [...history.past, history.present];
  if (past.length > maxSteps) past.splice(0, past.length - maxSteps);
  return { past, present: next, future: [] };
}

export function undoHistory<T>(history: EditorHistory<T>): EditorHistory<T> {
  if (history.past.length === 0) return history;
  const previous = history.past[history.past.length - 1]!;
  return {
    past: history.past.slice(0, -1),
    present: previous,
    future: [history.present, ...history.future],
  };
}

export function redoHistory<T>(history: EditorHistory<T>): EditorHistory<T> {
  if (history.future.length === 0) return history;
  const next = history.future[0]!;
  return {
    past: [...history.past, history.present],
    present: next,
    future: history.future.slice(1),
  };
}

export function canUndo<T>(history: EditorHistory<T>): boolean {
  return history.past.length > 0;
}

export function canRedo<T>(history: EditorHistory<T>): boolean {
  return history.future.length > 0;
}
