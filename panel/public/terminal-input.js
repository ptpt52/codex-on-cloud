// Native clipboard edits and assistant controls must apply the same policy
// before any text (including a replacement's backspaces) reaches the PTY.
export function terminalPaste(text, bracketed) {
  if (typeof text !== 'string' || !text || text.length > 32768 || text.includes('\0') || new TextEncoder().encode(text).length > 32768) throw new Error('粘贴文字需在 32 KiB 内');
  if (!bracketed && /[\r\n]/.test(text)) throw new Error('当前程序未启用多行粘贴保护，请分行粘贴并手动提交');
  const clean = text.replace(/\x1b\[20[01]~/g, '');
  return bracketed ? `\x1b[200~${clean}\x1b[201~` : clean;
}
