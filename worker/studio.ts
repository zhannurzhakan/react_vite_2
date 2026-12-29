import { products } from '../shared/catalog'
import { checkQuestions } from '../shared/check-questions'
import {
  BRANCH_VARIANTS,
  MAX_BALLOT_IMAGE,
  MAX_FIX_LENGTH,
  MAX_FULL_PROMPT_LENGTH,
  MAX_PROMPT_LENGTH,
  MAX_SOURCE_BYTES,
  MAX_SOURCE_SIDE,
  OUTPUT_SIDE,
  VOTERS,
  type CheckAnswer,
  type PhotoVersion,
  type StudioProduct,
  type Vote,
} from '../shared/studio'
import { loadNews, readNews } from './news'

const IMAGE_MODEL = '@cf/black-forest-labs/flux-2-klein-4b'
const TRANSLATE_MODEL = '@cf/google/gemma-4-26b-a4b-it'
const CHECK_MODEL = '@cf/google/gemma-4-26b-a4b-it'
const FIX_MODEL = '@cf/google/gemma-4-26b-a4b-it'

// Ключи в KV:
//   original:<товар>             исходное фото (имя картинки в его метаданных)
//   image:<товар>:<картинка>     сами картинки: исходные и сгенерированные
//   version:<товар>:<картинка>   промпт и перевод версии
//   current:<товар>              какая картинка стоит на сайте
type Stored = Omit<PhotoVersion, 'url'>

// Каким должно быть дописанное в промпт: и после проверки, и в «Турнире»
const LINE_RULES =
  'Строка описывает, как картинка должна выглядеть ПОСЛЕ исправления, а не саму проблему: никогда не пиши, что ошибочная вещь есть на картинке. Для лишнего предмета пиши, что на его месте пусто, например: «На столе только товар, вокруг него чистая свободная поверхность». Не повторяй и не отменяй прежние строки. Не ссылайся на исходное фото и не пиши «как на фото»: цвет, форму и узор называй словами. Если строка с тем же смыслом уже есть, реши проблему другими словами. Если проблема в размере, называй настоящий размер сравнением (например, помещается на ладони); товар не должен парить в воздухе. Не длиннее 150 символов.'

// Общее правило для любого товара: дописывается к каждому переводу для модели картинок
const ONLY_PRODUCT_RULE =
  'Only the product itself comes from the input image; everything else in the scene is exactly what this description names.'

const photoUrl = (productId: string, imageId: string) => `/api/photos/${productId}/${imageId}`

function fail(message: string, status = 400) {
  return Response.json({ error: message }, { status })
}

const isProduct = (id: string) => products.some((product) => product.id === id)

/** Пароль сравниваем по хешам, чтобы время ответа его не выдавало. */
async function isOwner(request: Request, env: Env) {
  const header = request.headers.get('x-studio-password')
  if (!header || !env.STUDIO_PASSWORD) return false
  const digest = async (text: string) =>
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
  let given: string
  try {
    given = decodeURIComponent(header)
  } catch {
    return false
  }
  const [a, b] = await Promise.all([digest(given), digest(env.STUDIO_PASSWORD)])
  return a.reduce((diff, byte, i) => diff | (byte ^ b[i]), 0) === 0
}

function imageType(bytes: Uint8Array) {
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return 'image/png'
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg'
  if (bytes[0] === 0x52 && bytes[1] === 0x49) return 'image/webp'
  return null
}

/** Сайт присылает исходное фото только как PNG, уже уменьшенный. */
function isSmallPng(bytes: Uint8Array) {
  if (bytes.length < 24 || imageType(bytes) !== 'image/png') return false
  const view = new DataView(bytes.buffer, bytes.byteOffset)
  const width = view.getUint32(16)
  const height = view.getUint32(20)
  return width > 0 && height > 0 && width <= MAX_SOURCE_SIDE && height <= MAX_SOURCE_SIDE
}

async function originalId(env: Env, productId: string) {
  return env.PHOTOS.get(`original:${productId}`)
}

async function readProduct(env: Env, productId: string): Promise<StudioProduct> {
  const [original, current, list] = await Promise.all([
    originalId(env, productId),
    env.PHOTOS.get(`current:${productId}`),
    env.PHOTOS.list({ prefix: `version:${productId}:` }),
  ])
  const versions = await Promise.all(
    list.keys.map((key) => env.PHOTOS.get<Stored>(key.name, 'json')),
  )
  return {
    originalUrl: original ? photoUrl(productId, original) : null,
    current: current && current === original ? 'original' : current,
    versions: versions
      .flatMap((v) => (v ? [{ ...v, url: photoUrl(productId, v.id) }] : []))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
  }
}

async function saveOriginal(request: Request, env: Env, productId: string) {
  if (Number(request.headers.get('content-length') ?? 0) > MAX_SOURCE_BYTES) {
    return fail('Фото слишком большое', 413)
  }
  const bytes = new Uint8Array(await request.arrayBuffer())
  if (bytes.length > MAX_SOURCE_BYTES || !isSmallPng(bytes)) {
    return fail(`Нужна картинка PNG не больше ${MAX_SOURCE_SIDE}×${MAX_SOURCE_SIDE}`)
  }
  // Новое имя у каждой загрузки: картинки кешируются браузером навсегда
  const id = crypto.randomUUID()
  await env.PHOTOS.put(`image:${productId}:${id}`, bytes)
  await env.PHOTOS.put(`original:${productId}`, id)
  return Response.json({ originalUrl: photoUrl(productId, id) }, { status: 201 })
}

async function readJson(request: Request) {
  try {
    return Object(await request.json()) as Record<string, unknown>
  } catch {
    return {}
  }
}

function readPrompt(value: unknown) {
  if (typeof value !== 'string') return null
  const prompt = value.trim()
  return prompt && prompt.length <= MAX_FULL_PROMPT_LENGTH ? prompt : null
}

/** Что это за товар: чтобы модель не угадывала по рисунку. */
function describe(productId: string) {
  const product = products.find((p) => p.id === productId)!
  return `${product.name} (${product.description}; цвет: ${product.color})`
}

/** Перевод пожелания на английский плюс общие правила для фото любого товара. */
async function translate(request: Request, env: Env, productId: string) {
  const prompt = readPrompt((await readJson(request)).prompt)
  if (!prompt) return fail(`Напишите промпт до ${MAX_FULL_PROMPT_LENGTH} символов`)

  const output = (await env.AI.run(TRANSLATE_MODEL, {
    messages: [
      {
        role: 'system',
        content:
          'You write the final English prompt for an image model that edits a product photo. The input is the product and the shop owner\'s request in Russian. ' +
          'First translate the request faithfully and keep every requirement: how many items, where and how they are placed, the setting, people. Do not drop, soften or replace anything, and add no new objects or people beyond a surface or support the product physically needs. ' +
          'Then add two or three short sentences: the product is a real three-dimensional physical object made of the material that fits its description, with natural light and shadows, photographed rather than drawn; it keeps its original shape, and you write out its actual colours and pattern from the product description; it is sharp and clearly visible. Never mention a reference image or original photo, unless the request asks to keep something from it. ' +
          'Make the scene physically believable. Give the real size from the description as a comparison a picture can show (for example: small, fits in an open palm), and keep it in proportion to hands, people and furniture; identical copies are all the same size. ' +
          'Every item stands, lies, hangs from a visible thread or hook, or is held: nothing floats. ' +
          'For a large place such as a hall, room or street, frame a close view: the product arranged neatly as a display on a table, stand or shelf in the foreground, with the place visible and softly blurred behind, so the small product stays clearly visible without being enlarged. ' +
          'When the request says otherwise about the product (several copies, small, far away, partly hidden), the request wins. Use positive statements. Reply with the prompt alone.',
      },
      { role: 'user', content: `Product: ${describe(productId)}\nRequest: ${prompt}` },
    ],
    temperature: 0,
    max_tokens: 900,
    chat_template_kwargs: { enable_thinking: false },
  } as never)) as { choices?: { message?: { content?: unknown } }[] }

  const content = output.choices?.[0]?.message?.content
  const promptEn = typeof content === 'string' ? content.trim() : ''
  if (!promptEn) return fail('Не получилось перевести промпт. Попробуйте ещё раз', 502)
  return Response.json({ promptEn: `${promptEn} ${ONLY_PRODUCT_RULE}` })
}

async function generate(request: Request, env: Env, productId: string) {
  const body = await readJson(request)
  const prompt = readPrompt(body.prompt)
  // Перевод чуть длиннее оригинала, поэтому запас
  const promptEn =
    typeof body.promptEn === 'string' ? body.promptEn.trim().slice(0, MAX_FULL_PROMPT_LENGTH * 3) : ''
  if (!prompt || !promptEn) return fail('Некорректный запрос')
  const basePrompt = readPrompt(body.basePrompt)

  const original = await originalId(env, productId)
  const source = original
    ? await env.PHOTOS.get(`image:${productId}:${original}`, 'arrayBuffer')
    : null
  if (!source) return fail('Исходное фото ещё не сохранилось. Подождите минуту и повторите', 409)

  const form = new FormData()
  form.append('prompt', promptEn)
  form.append('input_image_0', new Blob([source], { type: 'image/png' }), 'source.png')
  form.append('width', String(OUTPUT_SIDE))
  form.append('height', String(OUTPUT_SIDE))
  // Request нужен, чтобы получить тело multipart вместе с его boundary
  const multipart = new Response(form)

  const output = (await env.AI.run(IMAGE_MODEL, {
    multipart: {
      body: multipart.body,
      contentType: multipart.headers.get('content-type'),
    },
  } as never)) as { image?: string }
  if (!output.image) return fail('Модель не вернула картинку. Измените промпт', 502)

  const bytes = Uint8Array.from(atob(output.image), (char) => char.charCodeAt(0))
  if (!imageType(bytes)) return fail('Модель вернула не картинку', 502)

  const version: Stored = {
    id: crypto.randomUUID(),
    prompt,
    ...(basePrompt && basePrompt !== prompt ? { basePrompt } : {}),
    promptEn,
    createdAt: new Date().toISOString(),
  }
  await env.PHOTOS.put(`image:${productId}:${version.id}`, bytes)
  await env.PHOTOS.put(`version:${productId}:${version.id}`, JSON.stringify(version))
  return Response.json(
    { ...version, url: photoUrl(productId, version.id) } satisfies PhotoVersion,
    { status: 201 },
  )
}

function dataUrl(bytes: Uint8Array) {
  let binary = ''
  // Порциями: сразу весь файл в аргументы функции не помещается
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return `data:${imageType(bytes)};base64,${btoa(binary)}`
}

/** Ответ модели проверяем: по одному «да»/«нет» с пояснением на каждый вопрос. */
function readAnswers(content: unknown): CheckAnswer[] | null {
  if (typeof content !== 'string') return null
  try {
    // Модель иногда оборачивает JSON в ```: берём то, что между фигурными скобками
    const json = content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1)
    const { answers } = JSON.parse(json) as { answers?: { answer?: unknown; why?: unknown }[] }
    if (!Array.isArray(answers) || answers.length !== checkQuestions.length) return null
    const checked: CheckAnswer[] = []
    for (const [i, item] of answers.entries()) {
      const answer = String(item?.answer).trim().toLowerCase()
      if ((answer !== 'да' && answer !== 'нет') || typeof item.why !== 'string') return null
      checked.push({ question: checkQuestions[i], answer, why: item.why.trim() })
    }
    return checked
  } catch {
    return null
  }
}

/** Версия вместе с исходным фото и готовой картинкой — или ответ с ошибкой. */
async function loadVersion(env: Env, productId: string, version: unknown) {
  if (typeof version !== 'string' || !/^[\w-]{1,64}$/.test(version)) {
    return fail('Некорректный запрос')
  }
  const stored = await env.PHOTOS.get<Stored>(`version:${productId}:${version}`, 'json')
  if (!stored) return fail('Такой версии нет', 404)
  const original = await originalId(env, productId)
  const [source, result] = await Promise.all(
    [original, version].map((id) =>
      id ? env.PHOTOS.get(`image:${productId}:${id}`, 'arrayBuffer') : null,
    ),
  )
  if (!source || !result) return fail('Картинка ещё не сохранилась. Повторите через минуту', 409)
  return { stored, source, result }
}

const imagePart = (bytes: ArrayBuffer) => ({
  type: 'image_url',
  image_url: { url: dataUrl(new Uint8Array(bytes)) },
})

/** «Проверить»: модель сравнивает новую картинку с исходным фото. */
async function check(request: Request, env: Env, productId: string) {
  const product = products.find((p) => p.id === productId)!
  const loaded = await loadVersion(env, productId, (await readJson(request)).version)
  if (loaded instanceof Response) return loaded
  const { stored, source, result } = loaded

  const output = (await env.AI.run(CHECK_MODEL, {
    messages: [
      {
        role: 'system',
        content:
          'Ты проверяешь фото товара для интернет-магазина. Первая картинка — исходное фото товара, вторая — новая. ' +
          'Исходное фото может быть простым рисунком: объём, фактура, блики, фон и обстановка на новой картинке могут отличаться, это не делает товар другим. Сравнивай сам товар строго: это та вещь, что названа в названии, а форма, цвет и заметные детали исходного фото должны сохраниться. Если что-то из этого изменилось, это уже другой предмет. ' +
          'Посторонние предметы с исходного фото не должны переходить на новую картинку: всё, что есть на исходном фото кроме самого товара и о чём не просили в промпте владельца, на новой картинке лишнее. ' +
          'Фон и обстановка сцены, названные в промпте или подходящие к нему, лишними не считаются. Лишнее — это то, что мешает покупателю понять, что он покупает: посторонние предметы на товаре или вплотную к нему, лишние части, лишние руки. ' +
          'Ответь на каждый вопрос про новую картинку: сначала одно короткое предложение по-русски с объяснением, затем «да» или «нет», согласное с этим объяснением. ' +
          'Отвечай только JSON вида {"answers":[{"why":"...","answer":"да"}]}, по одному элементу на вопрос, в том же порядке.',
      },
      {
        role: 'user',
        content: [
          { type: 'text', text: `Название товара: ${product.name} (${product.description})` },
          { type: 'text', text: `Промпт владельца: ${stored.basePrompt ?? stored.prompt}` },
          { type: 'text', text: 'Исходное фото:' },
          imagePart(source),
          { type: 'text', text: 'Новая картинка:' },
          imagePart(result),
          {
            type: 'text',
            text: `Вопросы:\n${checkQuestions.map((q, i) => `${i + 1}. ${q}`).join('\n')}`,
          },
        ],
      },
    ],
    temperature: 0,
    max_tokens: 200 + checkQuestions.length * 150,
    chat_template_kwargs: { enable_thinking: false },
    response_format: { type: 'json_object' },
  } as never)) as { choices?: { message?: { content?: unknown } }[] }

  const answers = readAnswers(output.choices?.[0]?.message?.content)
  if (!answers) return fail('Модель ответила непонятно. Нажмите «Проверить» ещё раз', 502)
  return Response.json({ answers })
}

/** Одна новая строка промпта про проблему, которую нашла проверка. */
async function fix(request: Request, env: Env, productId: string) {
  const body = await readJson(request)
  const prompt = readPrompt(body.prompt)
  const { question, why } = body
  if (!prompt || typeof question !== 'string' || typeof why !== 'string') {
    return fail('Некорректный запрос')
  }

  const output = (await env.AI.run(FIX_MODEL, {
    messages: [
      {
        role: 'system',
        content:
          'Ты улучшаешь промпт для модели, которая делает фото товара из исходной картинки. Проверка нашла проблему. Напиши ОДНУ новую строку промпта по-русски, которая её исправит. ' +
          `${LINE_RULES} Ответь только этой строкой.`,
      },
      {
        role: 'user',
        content: `Товар: ${describe(productId)}\n\nПрежний промпт:\n${prompt}\n\nВопрос проверки: ${question.slice(0, 200)}\nОтвет «нет»: ${why.slice(0, 500)}`,
      },
    ],
    temperature: 0.2,
    max_tokens: 200,
    chat_template_kwargs: { enable_thinking: false },
  } as never)) as { choices?: { message?: { content?: unknown } }[] }

  const content = output.choices?.[0]?.message?.content
  // Ровно одна строка, даже если модель написала больше
  const line =
    typeof content === 'string'
      ? clip((content.trim().split('\n')[0] ?? '').trim(), MAX_FIX_LENGTH)
      : ''
  if (!line) return fail('Модель не придумала, что дописать. Попробуйте ещё раз', 502)
  return Response.json({ line })
}

/** Укладываем ответ модели в лимит, не обрывая на полуслове. */
function clip(text: string, max: number) {
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  const sentence = cut.lastIndexOf('.')
  if (sentence > max / 2) return cut.slice(0, sentence + 1)
  return cut.slice(0, cut.lastIndexOf(' ') + 1 || max).trim()
}

/** «Турнир», ветка Б: модель правит промпт владельца ещё до генерации. */
async function improve(request: Request, env: Env, productId: string) {
  const prompt = readPrompt((await readJson(request)).prompt)
  if (!prompt) return fail(`Напишите промпт до ${MAX_PROMPT_LENGTH} символов`)

  const output = (await env.AI.run(FIX_MODEL, {
    messages: [
      {
        role: 'system',
        content:
          'Владелец магазина написал промпт для фото товара. Улучши его ДО генерации и верни новый промпт целиком, по-русски. Сохрани все требования владельца: предметы, их количество, расположение, обстановку, людей. Не меняй количество предметов и не добавляй новых предметов и людей, кроме опоры, на которой товар держится. Несколько экземпляров товара всегда одинаковые и одного размера. Добавь то, чего не хватает хорошему фото товара: как товар стоит или висит, крупный план, свет, контраст с фоном, настоящий размер сравнением, материал и поверхность из описания. Пиши утвердительными предложениями и не ссылайся на исходное фото. Не больше четырёх коротких предложений, всего не длиннее 350 символов. Ответь только текстом промпта.',
      },
      { role: 'user', content: `Товар: ${describe(productId)}\nПромпт владельца: ${prompt}` },
    ],
    temperature: 0.4,
    max_tokens: 500,
    chat_template_kwargs: { enable_thinking: false },
  } as never)) as { choices?: { message?: { content?: unknown } }[] }

  const content = output.choices?.[0]?.message?.content
  const improved = typeof content === 'string' ? clip(content.trim(), MAX_PROMPT_LENGTH) : ''
  if (!improved) return fail('Не получилось поправить промпт. Попробуйте ещё раз', 502)
  return Response.json({ prompt: improved })
}

/** Ответы «нет», которые прислала страница: берём только то, что нужно модели. */
function readProblems(value: unknown) {
  if (!Array.isArray(value)) return []
  return value.slice(0, checkQuestions.length).flatMap((item) => {
    const { question, why } = Object(item) as Record<string, unknown>
    return typeof question === 'string' && typeof why === 'string'
      ? [`${question.slice(0, 200)} — нет: ${why.slice(0, 300)}`]
      : []
  })
}

/** «Турнир»: модель смотрит на картинку, называет, что не так, и пишет строку в промпт. */
async function revise(request: Request, env: Env, productId: string) {
  const body = await readJson(request)
  const loaded = await loadVersion(env, productId, body.version)
  if (loaded instanceof Response) return loaded
  const { stored, source, result } = loaded
  const problems = readProblems(body.problems)

  const output = (await env.AI.run(FIX_MODEL, {
    messages: [
      {
        role: 'system',
        content:
          'Ты улучшаешь фото товара для интернет-магазина. Первая картинка — исходное фото товара (это может быть простой рисунок), вторая — сделанная по промпту. Посмотри на вторую глазами придирчивого покупателя и назови ОДНУ самую заметную проблему: товар не такой, как в описании (цвет, форма, узор, материал, зеркальная или матовая поверхность), не выполнено пожелание владельца, неправдоподобный размер, что-то парит, есть лишние предметы, товар плохо виден или сливается с фоном. Если проверка уже нашла проблему, начни с неё. Если грубых ошибок нет, назови, что сделает фото заметно лучше. Затем напиши ОДНУ новую строку промпта по-русски, которая это исправит. ' +
          `${LINE_RULES} Отвечай только JSON вида {"problem":"...","line":"..."}.`,
      },
      {
        role: 'user',
        content: [
          { type: 'text', text: `Товар: ${describe(productId)}` },
          { type: 'text', text: `Промпт владельца: ${stored.basePrompt ?? stored.prompt}` },
          { type: 'text', text: `Промпт этой картинки:\n${stored.prompt}` },
          { type: 'text', text: 'Исходное фото:' },
          imagePart(source),
          { type: 'text', text: 'Новая картинка:' },
          imagePart(result),
          {
            type: 'text',
            text: problems.length
              ? `Проверка нашла:\n${problems.join('\n')}`
              : 'Проверка ответила «да» на все вопросы.',
          },
        ],
      },
    ],
    temperature: 0.2,
    max_tokens: 400,
    chat_template_kwargs: { enable_thinking: false },
    response_format: { type: 'json_object' },
  } as never)) as { choices?: { message?: { content?: unknown } }[] }

  const revision = readRevision(output.choices?.[0]?.message?.content)
  if (!revision) return fail('Модель не придумала, что дописать. Попробуйте ещё раз', 502)
  return Response.json(revision)
}

function readRevision(content: unknown) {
  if (typeof content !== 'string') return null
  try {
    const json = content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1)
    const { problem, line } = JSON.parse(json) as { problem?: unknown; line?: unknown }
    if (typeof problem !== 'string' || typeof line !== 'string') return null
    // Ровно одна строка: перенос внутри сломал бы счёт длины промпта
    const single = clip(line.replace(/\s+/g, ' ').trim(), MAX_FIX_LENGTH)
    return single ? { problem: problem.trim().slice(0, 300), line: single } : null
  } catch {
    return null
  }
}

const isImageUrl = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length <= MAX_BALLOT_IMAGE &&
  /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/]+=*$/.test(value)

/** Номер и фразу достаём из ответа, даже если модель добавила что-то вокруг JSON. */
function readVote(output: unknown, count: number) {
  const { choices, response } = Object(output) as {
    choices?: { message?: { content?: unknown } }[]
    response?: unknown
  }
  const content = choices?.[0]?.message?.content ?? response
  const text = typeof content === 'string' ? content : JSON.stringify(content ?? '')
  const winner = Number(/"?winner"?\s*[:=]\s*"?\s*(?:№|#)?\s*(\d+)/i.exec(text)?.[1])
  if (!Number.isInteger(winner) || winner < 1 || winner > count) return null
  const reason = /"reason"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(text)?.[1] ?? ''
  return { winner, reason: clip(reason.replace(/\\(["\\/])/g, '$1').replace(/\\n/g, ' ').trim(), 300) }
}

/** «Турнир»: три модели смотрят все варианты и каждая выбирает лучший. */
async function vote(request: Request, env: Env, productId: string) {
  const body = await readJson(request)
  const prompt = readPrompt(body.prompt)
  const { original, sheet, candidates } = body
  if (
    !prompt ||
    !isImageUrl(original) ||
    !isImageUrl(sheet) ||
    !Array.isArray(candidates) ||
    candidates.length < 2 ||
    candidates.length > 2 * BRANCH_VARIANTS ||
    !candidates.every(isImageUrl)
  ) {
    return fail('Некорректный запрос')
  }
  const count = candidates.length
  const text = (value: string) => ({ type: 'text', text: value })
  const image = (url: string) => ({ type: 'image_url', image_url: { url } })

  const task =
    `You are on a jury choosing the best product photo for an online shop.\n` +
    `Product: ${describe(productId)}\nThe shop owner asked for: ${prompt}\n`
  const rules =
    `Pick exactly one winner from 1 to ${count}: the photo that shows the same product as the reference ` +
    `(same colours and details), does what the owner asked and would make a buyer want it. ` +
    `Explain in one sentence in Russian what makes it better than the others. ` +
    `Reply with JSON only: {"winner": <number>, "reason": "<sentence>"}`

  // Без системного сообщения: часть моделей не принимает его вместе с картинкой
  const separate = [
    text(`${task}Reference picture of the product:`),
    image(original),
    ...candidates.flatMap((url, i) => [text(`Photo ${i + 1}:`), image(url)]),
    text(rules),
  ]
  const together = [
    text(
      `${task}The picture is one sheet: the cell marked REFERENCE shows the product, ` +
        `the cells with numbers 1 to ${count} are the photos.\n${rules}`,
    ),
    image(sheet),
  ]

  const ask = async (model: string, content: unknown[]): Promise<Vote> => {
    let reason = 'Ответила непонятно'
    // Две попытки: модель иногда отвечает не с первого раза
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const output = await env.AI.run(model as never, {
          messages: [{ role: 'user', content }],
          temperature: 0,
          max_tokens: 500,
          // Только для gemma: без размышлений ответ приходит сразу
          ...(model.includes('gemma') ? { chat_template_kwargs: { enable_thinking: false } } : {}),
        } as never)
        const picked = readVote(output, count)
        if (picked) return { model, ...picked }
      } catch (caught) {
        console.error('Фотостудия: модель не проголосовала', model, caught)
        // Лицензию за владельца не принимаем: только говорим, что она нужна
        if (/5016|Model Agreement/i.test(String(caught))) {
          return { model, winner: null, reason: 'Нужно принять лицензию Meta, она ещё не принята' }
        }
        reason = 'Модель не ответила'
      }
    }
    return { model, winner: null, reason }
  }

  const votes = await Promise.all(
    VOTERS.map((voter) => ask(voter.model, voter.sheet ? together : separate)),
  )
  return Response.json({ votes })
}

/** «Заменить на сайте»: id версии, 'original' или null — вернуть рисунок. */
async function publish(request: Request, env: Env, productId: string) {
  const { version } = await readJson(request)
  if (version === null) {
    await env.PHOTOS.delete(`current:${productId}`)
    return Response.json({ current: null })
  }
  let imageId: string | null = null
  if (version === 'original') {
    imageId = await originalId(env, productId)
  } else if (typeof version === 'string' && /^[\w-]{1,64}$/.test(version)) {
    imageId = (await env.PHOTOS.get(`version:${productId}:${version}`)) ? version : null
  }
  if (!imageId) return fail('Такой версии нет', 404)
  await env.PHOTOS.put(`current:${productId}`, imageId)
  return Response.json({ current: version })
}

export async function handleStudio(request: Request, env: Env) {
  // Генерация тратит лимит Workers AI и меняет витрину, поэтому только по паролю
  if (!env.STUDIO_PASSWORD) return fail('Пароль фотостудии не задан на сервере', 503)
  if (!(await isOwner(request, env))) return fail('Неверный пароль', 401)

  const { pathname } = new URL(request.url)
  const [, , , action, productId] = pathname.split('/')
  const { method } = request

  try {
    // Новости не привязаны к товару; тексты из лент видит только владелец
    if (action === 'news' && !productId) {
      if (method === 'GET') return Response.json({ items: await readNews(env) })
      if (method === 'POST') return Response.json(await loadNews(env))
    }
    if (!productId || !isProduct(productId)) return fail('Не найдено', 404)
    if (action === 'translate' && method === 'POST') {
      return await translate(request, env, productId)
    }
    if (action === 'fix' && method === 'POST') return await fix(request, env, productId)
    if (action === 'improve' && method === 'POST') return await improve(request, env, productId)
    if (action === 'revise' && method === 'POST') return await revise(request, env, productId)
    if (action === 'vote' && method === 'POST') return await vote(request, env, productId)
    if (action === 'products' && method === 'GET') {
      return Response.json(await readProduct(env, productId))
    }
    if (action === 'original' && method === 'PUT') {
      return await saveOriginal(request, env, productId)
    }
    if (action === 'generate' && method === 'POST') {
      return await generate(request, env, productId)
    }
    if (action === 'check' && method === 'POST') {
      return await check(request, env, productId)
    }
    if (action === 'publish' && method === 'POST') {
      return await publish(request, env, productId)
    }
    return fail('Не найдено', 404)
  } catch (caught) {
    console.error('Фотостудия: запрос не выполнен', caught)
    return fail('Не получилось. Попробуйте ещё раз чуть позже', 502)
  }
}

/** Картинки открыты всем: имя случайное, а стоящие на сайте и так видны. */
export async function servePhoto(request: Request, env: Env) {
  const [, , , productId, imageId] = new URL(request.url).pathname.split('/')
  if (!productId || !isProduct(productId) || !/^[\w-]{1,64}$/.test(imageId ?? '')) {
    return fail('Не найдено', 404)
  }
  const bytes = await env.PHOTOS.get(`image:${productId}:${imageId}`, 'arrayBuffer')
  if (!bytes) return fail('Не найдено', 404)
  return new Response(bytes, {
    headers: {
      'Content-Type': imageType(new Uint8Array(bytes)) ?? 'application/octet-stream',
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}

/** Каталог с фото, которые владелец поставил на сайт. Без KV — просто каталог. */
export async function catalogWithPhotos(env: Env) {
  try {
    return await Promise.all(
      products.map(async (product) => {
        const imageId = await env.PHOTOS.get(`current:${product.id}`)
        return imageId ? { ...product, image: photoUrl(product.id, imageId) } : product
      }),
    )
  } catch (caught) {
    console.error('Не удалось прочитать фото товаров', caught)
    return products
  }
}
