// KeyboardEvent.code -> UGAS keyboard input name (§11.4). Both name key positions on a US QWERTY layout.
const NAMED: Record<string, string> = {
  Space: 'Space', Enter: 'Enter', Escape: 'Escape', Tab: 'Tab', Backspace: 'Backspace',
  Delete: 'Delete', Insert: 'Insert', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown',
  CapsLock: 'CapsLock',
  ShiftLeft: 'LeftShift', ShiftRight: 'RightShift',
  ControlLeft: 'LeftCtrl', ControlRight: 'RightCtrl',
  AltLeft: 'LeftAlt', AltRight: 'RightAlt',
  MetaLeft: 'LeftMeta', MetaRight: 'RightMeta',
  ArrowUp: 'UpArrow', ArrowDown: 'DownArrow', ArrowLeft: 'LeftArrow', ArrowRight: 'RightArrow',
  Minus: 'Minus', Equal: 'Equals', BracketLeft: 'LeftBracket', BracketRight: 'RightBracket',
  Backslash: 'Backslash', Semicolon: 'Semicolon', Quote: 'Quote', Comma: 'Comma', Period: 'Period',
  Slash: 'Slash', Backquote: 'Backquote',
  NumpadAdd: 'NumpadAdd', NumpadSubtract: 'NumpadSubtract', NumpadMultiply: 'NumpadMultiply',
  NumpadDivide: 'NumpadDivide', NumpadDecimal: 'NumpadDecimal', NumpadEnter: 'NumpadEnter',
};

/** KeyboardEvent.code -> UGAS input name (`KeyW` -> `Key.W`, `Digit1` -> `Key.1`). Null when unmapped. */
export function ugasKey(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return `Key.${code.slice(3)}`;
  if (/^Digit[0-9]$/.test(code)) return `Key.${code.slice(5)}`;
  if (/^Numpad[0-9]$/.test(code)) return `Key.${code}`;
  if (/^F([1-9]|1[0-2])$/.test(code)) return `Key.${code}`;
  const n = NAMED[code];
  return n ? `Key.${n}` : null;
}

/** Forwards window keyboard events to `set`; releases held keys on blur. Returns a cleanup. */
export function bindKeyboard(set: (input: string, value: number) => void): () => void {
  const held = new Set<string>();
  const down = (e: KeyboardEvent) => {
    const k = ugasKey(e.code);
    if (!k || e.repeat || held.has(k)) return;
    held.add(k);
    set(k, 1);
  };
  const up = (e: KeyboardEvent) => {
    const k = ugasKey(e.code);
    if (!k || !held.delete(k)) return;
    set(k, 0);
  };
  const blur = () => {
    for (const k of held) set(k, 0);
    held.clear();
  };
  window.addEventListener('keydown', down);
  window.addEventListener('keyup', up);
  window.addEventListener('blur', blur);
  return () => {
    blur();
    window.removeEventListener('keydown', down);
    window.removeEventListener('keyup', up);
    window.removeEventListener('blur', blur);
  };
}
