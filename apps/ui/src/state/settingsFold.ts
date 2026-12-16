const FOLDED_KEY = 'ui.settingsCreateFolded';

/** Only a fold you made counts: with nothing stored, or anything else, Create is open. */
export const parseCreateFolded = (value: string | null): boolean => value === '1';

/** Whether you folded Create in Settings' menu, kept in this computer's storage. */
export function readCreateFolded(): boolean {
  try {
    return parseCreateFolded(localStorage.getItem(FOLDED_KEY));
  } catch {
    return false;
  }
}

export function writeCreateFolded(folded: boolean): void {
  try {
    localStorage.setItem(FOLDED_KEY, folded ? '1' : '0');
  } catch {
    // Remembering is a convenience.
  }
}

/** Create in Settings' menu: `folded` is your choice, which is stored; `revealed` shows it anyway, for a page in it you opened. */
export interface CreateFold {
  folded: boolean;
  revealed: boolean;
}

export const createShown = (fold: CreateFold): boolean => !fold.folded || fold.revealed;

/** A click on the header: what is on screen folds, what isn't opens. Both are your choice, so `revealed` ends. */
export const toggleCreate = (fold: CreateFold): CreateFold => ({ folded: createShown(fold), revealed: false });
