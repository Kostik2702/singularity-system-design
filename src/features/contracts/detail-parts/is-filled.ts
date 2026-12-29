export function isFilled(text: string | undefined): boolean {
  return (text ?? '').trim() !== '';
}
