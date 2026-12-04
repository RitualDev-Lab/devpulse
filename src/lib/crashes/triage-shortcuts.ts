export type TriageShortcutCommand =
  | { type: "next" }
  | { type: "prev" }
  | { type: "open" }
  | { type: "close" }
  | { type: "resolve" }
  | { type: "ignore" }
  | { type: "assign" };

/**
 * Pure keyboard-first crash & trace triage key resolver (ignores form inputs & modifier chords).
 */
export function resolveTriageKeyboardCommand(params: {
  key: string;
  targetTagName?: string | null;
  isContentEditable?: boolean;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
}): TriageShortcutCommand | null {
  const tag = (params.targetTagName || "").toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || params.isContentEditable) {
    return null;
  }
  if (params.metaKey || params.ctrlKey || params.altKey) {
    return null;
  }

  switch (params.key) {
    case "j":
    case "J":
      return { type: "next" };
    case "k":
    case "K":
      return { type: "prev" };
    case "Enter":
      return { type: "open" };
    case "Escape":
      return { type: "close" };
    case "r":
    case "R":
      return { type: "resolve" };
    case "i":
    case "I":
      return { type: "ignore" };
    case "a":
    case "A":
      return { type: "assign" };
    default:
      return null;
  }
}
