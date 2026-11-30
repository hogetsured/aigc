export interface QueuedProblemImage {
  id: number
  file: File
}

export function clipboardImage(data: Pick<DataTransfer, 'files' | 'items'>): File | null {
  const image = Array.from(data.files).find(file => file.type.startsWith('image/'))
  if (image) return image
  for (const item of Array.from(data.items)) {
    if (item.kind !== 'file' || !item.type.startsWith('image/')) continue
    const file = item.getAsFile()
    if (file) return file
  }
  return null
}
