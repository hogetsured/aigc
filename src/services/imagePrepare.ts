import { MAX_PROBLEM_IMAGE_BYTES } from '../../shared/problemExtraction'

const maxLongEdge = 1600

function encodeJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Image encoding failed')), 'image/jpeg', quality)
  })
}

export async function prepareProblemImage(file: File, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted()
  const image = await createImageBitmap(file)
  const canvas = document.createElement('canvas')
  try {
    signal.throwIfAborted()
    const scale = Math.min(1, maxLongEdge / Math.max(image.width, image.height))
    canvas.width = Math.max(1, Math.round(image.width * scale))
    canvas.height = Math.max(1, Math.round(image.height * scale))
    const context = canvas.getContext('2d', { alpha: false })
    if (!context) throw new Error('Canvas unavailable')
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.imageSmoothingQuality = 'high'
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    let blob = await encodeJpeg(canvas, .94)
    signal.throwIfAborted()
    if (blob.size > MAX_PROBLEM_IMAGE_BYTES) blob = await encodeJpeg(canvas, .82)
    signal.throwIfAborted()
    if (blob.size > MAX_PROBLEM_IMAGE_BYTES) throw new Error('Image too large')
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(reader.error)
      reader.readAsDataURL(blob)
    })
  } finally {
    image.close()
    canvas.width = 0
    canvas.height = 0
  }
}
