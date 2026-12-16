/** Files from a paste or drop, including OS file copies such as videos copied in Windows Explorer. */
export function clipboardFiles(data: DataTransfer | null): File[] {
  if (!data) return []
  const files = Array.from(data.files)
  return files.length ? files : Array.from(data.items)
    .filter(item => item.kind === 'file')
    .map(item => item.getAsFile()).filter((file): file is File => file !== null)
}
