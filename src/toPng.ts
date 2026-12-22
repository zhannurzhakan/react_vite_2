import { MAX_SOURCE_SIDE } from '../shared/studio'

/** Вписывает картинку в белый квадрат, который принимает модель. */
export async function toSquarePng(source: Blob): Promise<Blob> {
  const url = URL.createObjectURL(source)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = MAX_SOURCE_SIDE
    const context = canvas.getContext('2d')!
    context.fillStyle = '#fff'
    context.fillRect(0, 0, MAX_SOURCE_SIDE, MAX_SOURCE_SIDE)
    const scale = MAX_SOURCE_SIDE / Math.max(image.naturalWidth, image.naturalHeight)
    const width = image.naturalWidth * scale
    const height = image.naturalHeight * scale
    context.drawImage(
      image,
      (MAX_SOURCE_SIDE - width) / 2,
      (MAX_SOURCE_SIDE - height) / 2,
      width,
      height,
    )
    return await new Promise((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('canvas'))), 'image/png'),
    )
  } catch {
    throw new Error('Не получилось открыть картинку. Выберите PNG, JPEG или WebP.')
  } finally {
    URL.revokeObjectURL(url)
  }
}
