// Картинки для голосования в «Турнире»: уменьшенные копии и общий лист
// с номерами для модели, которая принимает только одну картинку.

/** Сторона уменьшенной копии и ячейки листа */
const SIDE = 512
const CELL = 384
const COLUMNS = 3

async function load(url: string) {
  const response = await fetch(url)
  if (!response.ok) throw new Error('Не получилось загрузить картинку для голосования')
  return createImageBitmap(await response.blob())
}

function blank(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')!
  context.fillStyle = '#fff'
  context.fillRect(0, 0, width, height)
  return { canvas, context }
}

/** Картинка целиком, по центру квадрата */
function place(
  context: CanvasRenderingContext2D,
  image: ImageBitmap,
  x: number,
  y: number,
  side: number,
) {
  const scale = Math.min(side / image.width, side / image.height)
  const width = image.width * scale
  const height = image.height * scale
  context.drawImage(image, x + (side - width) / 2, y + (side - height) / 2, width, height)
}

const jpeg = (canvas: HTMLCanvasElement) => canvas.toDataURL('image/jpeg', 0.85)

function small(image: ImageBitmap) {
  const { canvas, context } = blank(SIDE, SIDE)
  place(context, image, 0, 0, SIDE)
  return jpeg(canvas)
}

/** Первая ячейка — образец товара, дальше варианты с номерами 1, 2, 3… */
function sheet(images: ImageBitmap[]) {
  const rows = Math.ceil(images.length / COLUMNS)
  const { canvas, context } = blank(COLUMNS * CELL, rows * CELL)
  context.font = 'bold 36px sans-serif'
  context.textBaseline = 'middle'
  images.forEach((image, i) => {
    const x = (i % COLUMNS) * CELL
    const y = Math.floor(i / COLUMNS) * CELL
    place(context, image, x, y, CELL)
    context.strokeStyle = '#000'
    context.lineWidth = 6
    context.strokeRect(x, y, CELL, CELL)
    const label = i === 0 ? 'REFERENCE' : String(i)
    context.fillStyle = '#000'
    context.fillRect(x, y, context.measureText(label).width + 32, 56)
    context.fillStyle = '#fff'
    context.fillText(label, x + 16, y + 30)
  })
  return jpeg(canvas)
}

export async function prepareBallot(originalUrl: string, photoUrls: string[]) {
  const [original, ...photos] = await Promise.all([originalUrl, ...photoUrls].map(load))
  return {
    original: small(original),
    candidates: photos.map(small),
    sheet: sheet([original, ...photos]),
  }
}
