import { handleConsultant } from './consultant'
import { handleInbox } from './inbox'
import { loadNews, publicNews } from './news'
import { handleOrderConfirm } from './order'
import { catalogWithPhotos, handleStudio, servePhoto } from './studio'
import {
  MAX_QUANTITY,
  deliveryPrice,
  orderLimitError,
  products,
  type OrderResponse,
} from '../shared/catalog'

function error(message: string, status = 400) {
  return Response.json({ error: message }, { status })
}

function isFilled(value: unknown, maxLength: number): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= maxLength
  )
}

// Цены считаются здесь по каталогу: суммам из браузера доверять нельзя.
function subtotalOf(items: unknown): number | null {
  if (!Array.isArray(items) || items.length === 0) return null
  if (items.length > products.length) return null

  let subtotal = 0
  for (const item of items) {
    const product = products.find((p) => p.id === item?.id)
    const quantity: unknown = item?.quantity
    if (
      !product ||
      typeof quantity !== 'number' ||
      !Number.isInteger(quantity) ||
      quantity < 1 ||
      quantity > MAX_QUANTITY
    ) {
      return null
    }
    subtotal += product.price * quantity
  }
  return subtotal
}

async function createOrder(request: Request) {
  let body: Record<string, unknown>
  try {
    body = Object(await request.json())
  } catch {
    return error('Некорректный запрос')
  }

  if (!isFilled(body.name, 100)) return error('Укажите имя')
  if (
    !isFilled(body.phone, 30) ||
    body.phone.replace(/\D/g, '').length < 10
  ) {
    return error('Укажите телефон полностью')
  }
  if (!isFilled(body.address, 300)) return error('Укажите адрес доставки')

  const subtotal = subtotalOf(body.items)
  if (subtotal === null) return error('Проверьте состав корзины')
  const overLimit = orderLimitError(subtotal)
  if (overLimit) return error(overLimit)

  // Демо: заказ проверяется, но пока никуда не сохраняется.
  const order: OrderResponse = {
    orderId: crypto.randomUUID().slice(0, 8).toUpperCase(),
    total: subtotal + deliveryPrice(subtotal),
  }
  return Response.json(order, { status: 201 })
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url)

    if (pathname === '/api/products' && request.method === 'GET') {
      return Response.json(await catalogWithPhotos(env))
    }

    if (pathname === '/api/news' && request.method === 'GET') {
      return Response.json({ items: await publicNews(env) })
    }

    if (pathname === '/api/orders' && request.method === 'POST') {
      return createOrder(request)
    }

    if (pathname === '/api/consultant' && request.method === 'POST') {
      return handleConsultant(request, env)
    }

    if (pathname === '/api/consultant/order' && request.method === 'POST') {
      return handleOrderConfirm(request)
    }

    if (pathname === '/api/inbox' && request.method === 'POST') {
      return handleInbox(request, env)
    }

    if (pathname.startsWith('/api/studio/')) {
      return handleStudio(request, env)
    }

    if (pathname.startsWith('/api/photos/') && request.method === 'GET') {
      return servePhoto(request, env)
    }

    return error('Не найдено', 404)
  },

  // Раз в день по расписанию из cloudflare.config.ts
  async scheduled(_controller, env) {
    const { added, today, failed } = await loadNews(env)
    console.log('Новости по расписанию', { added, today, failed })
  },
} satisfies ExportedHandler<Env>
