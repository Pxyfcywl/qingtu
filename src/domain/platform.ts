export function resolveStorageDirectory(directory: string, existing: boolean): string {
  if (existing) return directory;
  const separator = directory.includes('\\') && !directory.startsWith('/') ? '\\' : '/';
  return directory.replace(/[\\/]$/, '') + separator + '轻图资料库';
}

export function isMarkdownSelectShortcut(
  event: Pick<KeyboardEvent, 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'key' | 'code' | 'isComposing'>
): boolean {
  return (
    event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    !event.isComposing &&
    (event.key.toLowerCase() === 'a' || event.code === 'KeyA')
  );
}
