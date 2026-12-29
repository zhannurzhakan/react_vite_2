import {
  NEWS_PER_DAY,
  newsSources,
  type LoadedNews,
  type NewsRun,
  type PublicNews,
} from '../shared/news'

// Всё, что приходит из лент, — чужой текст. Мы его только чистим, обрезаем и храним
// как данные: ничего из него не выполняется и командой ни для кого не служит.
// Картинки из лент не берём совсем.

/** Все новости лежат одним списком, свежие сверху */
const NEWS_KEY = 'news:items'
const NEWS_KEEP = 200
const MAX_AGE_DAYS = 30
// Ленты большие (мегабайты), а нужны только верхние записи
const MAX_FEED_ITEMS = 12
const MAX_FEED_BYTES = 1_500_000

const TOPIC =
  /\b(ornaments?|baubles?|decorations?|decorat(?:e|ed|ing)|decor|christmas trees?|tree[- ]toppers?|garlands?|wreaths?|tinsel|fairy lights|christmas lights|nutcrackers?|stockings?)\b/i
// В тех же лентах много про растения, еду и распродажи: это не про игрушки и декор
const OFF_TOPIC =
  /\b(recipes?|food|amaryllis|poinsettias?|hellebores?|paperwhites?|plants?|replant|garden\w*|wildlife|bird feeder|recycl\w*|pests?|gift guide|deals?|sales?)\b/i

type Source = (typeof newsSources)[number]
type Entry = Omit<LoadedNews, 'loadedOn'>

export const readNews = async (env: Env) =>
  (await env.PHOTOS.get<LoadedNews[]>(NEWS_KEY, 'json')) ?? []

/** Посетителям — только переписанное. Исходные тексты не отдаём никогда. */
export async function publicNews(env: Env): Promise<PublicNews[]> {
  return (await readNews(env)).flatMap(({ id, source, link, publishedAt, rewritten }) =>
    rewritten
      ? [{ id, source, link, publishedAt, title: rewritten.title, text: rewritten.text }]
      : [],
  )
}

/** День по Астане: по нему считаем «не больше трёх в день» */
const dayOf = (date: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Almaty' }).format(date)

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
}

const decode = (text: string) =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
    if (code[0] !== '#') return ENTITIES[code.toLowerCase()] ?? match
    const hex = code[1] === 'x' || code[1] === 'X'
    const point = hex ? parseInt(code.slice(2), 16) : Number(code.slice(1))
    return point <= 0x10ffff ? String.fromCodePoint(point) : match
  })

/** Из куска ленты делаем простой текст: без разметки и невидимых знаков. */
function plain(raw: string, max: number) {
  const html = decode(raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1'))
  const text = decode(
    html
      // Подписи к картинкам («Image credit…») без самих картинок не нужны
      .replace(/<(script|style|figure|figcaption)\b[\s\S]*?<\/\1>/gi, ' ')
      // Теги внутри строки убираем без пробела, чтобы не получалось «Paris .»
      .replace(/<\/?(?:a|b|i|u|em|strong|span|sup|sub)\b[^>]*>/gi, '')
      .replace(/<\/?[a-z!][^>]*>/gi, ' '),
  )
    .replace(/[\s\p{C}]+/gu, ' ')
    // Хвост, который WordPress приписывает к каждому описанию
    .replace(/ The post .* appeared first on .*$/, '')
    .trim()
  if (text.length <= max) return text
  return `${text.slice(0, text.lastIndexOf(' ', max) + 1 || max).trim()}…`
}

/**
 * Содержимое первого тега name в записи. Ищем строками, а не регулярным выражением:
 * ленты большие, а у Worker мало процессорного времени.
 */
function field(item: string, name: string) {
  const tag = `<${name}`
  let open = item.indexOf(tag)
  while (open >= 0 && !/[\s>]/.test(item.charAt(open + tag.length))) {
    open = item.indexOf(tag, open + 1)
  }
  if (open < 0) return ''
  const start = item.indexOf('>', open) + 1
  const end = item.indexOf(`</${name}>`, start)
  return start > 0 && end >= 0 ? item.slice(start, end) : ''
}

/** Начало статьи: всю целиком разбирать незачем. */
const lead = (item: string) =>
  field(item, 'content:encoded')
    .replace(/<img\b[^>]*>/gi, '')
    .slice(0, 12000)
    .replace(/<[^>]*$/, '')

/** Ссылка годится, только если это https на сайт самого источника. */
function safeLink(raw: string, source: Source) {
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:' || url.hostname !== new URL(source.feed).hostname) return null
    url.search = ''
    url.hash = ''
    return url.href
  } catch {
    return null
  }
}

/** Подходящие свежие записи из начала RSS-ленты. */
export function parseFeed(xml: string, source: Source, now: Date): Entry[] {
  const oldest = now.getTime() - MAX_AGE_DAYS * 86_400_000
  return xml
    .split('</item>')
    .slice(0, -1)
    .slice(0, MAX_FEED_ITEMS)
    .flatMap((part) => {
      // Перед первой записью в куске ещё заголовок ленты
      const item = part.slice(Math.max(part.search(/<item[\s>]/), 0))
      const title = plain(field(item, 'title'), 200)
      const link = safeLink(plain(field(item, 'link'), 500), source)
      const published = Date.parse(plain(field(item, 'pubDate'), 60))
      if (!title || !link || !(published >= oldest && published <= now.getTime() + 86_400_000)) {
        return []
      }
      if (!TOPIC.test(title) || OFF_TOPIC.test(title)) return []
      return [
        {
          id: crypto.randomUUID(),
          source: source.name,
          title,
          // Начало статьи содержательнее анонса: в анонсе бывает одна фраза
          summary: plain(lead(item), 800) || plain(field(item, 'description'), 800),
          link,
          publishedAt: new Date(published).toISOString(),
        },
      ]
    })
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
}

async function readFeed(source: Source, now: Date) {
  const response = await fetch(source.feed, {
    headers: {
      'User-Agent': 'NewsReader/1.0',
      Accept: 'application/rss+xml, application/xml, text/xml',
    },
    signal: AbortSignal.timeout(20_000),
  })
  if (!response.ok || !response.body) throw new Error(`Лента ответила ${response.status}`)

  // Читаем, только пока не набрали нужное число записей
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let xml = ''
  let bytes = 0
  let items = 0
  let from = 0
  while (items < MAX_FEED_ITEMS && bytes < MAX_FEED_BYTES) {
    const { done, value } = await reader.read()
    if (done) break
    bytes += value.length
    xml += decoder.decode(value, { stream: true })
    for (let end = xml.indexOf('</item>', from); end >= 0; end = xml.indexOf('</item>', from)) {
      items++
      from = end + 7
    }
  }
  await reader.cancel()
  if (!items) throw new Error('В ленте нет записей')
  return parseFeed(xml, source, now)
}

/** По этим ключам узнаём повтор: та же ссылка или тот же заголовок. */
const keysOf = ({ link, title }: Entry) => [
  link.replace(/\/$/, '').toLowerCase(),
  title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ''),
]

/** Загружает свежие новости: вместе с прошлыми запусками не больше трёх за день. */
export async function loadNews(env: Env, now = new Date()): Promise<NewsRun> {
  const stored = await readNews(env)
  const day = dayOf(now)
  const today = stored.filter((item) => item.loadedOn === day).length
  const added: LoadedNews[] = []
  const failed: string[] = []

  if (today < NEWS_PER_DAY) {
    // Первыми берём источники, из которых у нас пока меньше всего
    const count = (name: string) => stored.filter((item) => item.source === name).length
    const sources = [...newsSources].sort((a, b) => count(a.name) - count(b.name))
    const feeds = await Promise.allSettled(sources.map((source) => readFeed(source, now)))
    const queues = feeds.map((feed, i) => {
      if (feed.status === 'fulfilled') return feed.value
      console.error(`Новости: лента ${sources[i].name} не открылась`, feed.reason)
      failed.push(sources[i].name)
      return []
    })

    // По одной из каждого источника по кругу, чтобы один не занял весь день
    const seen = new Set(stored.flatMap(keysOf))
    const room = () => today + added.length < NEWS_PER_DAY
    while (room() && queues.some((queue) => queue.length)) {
      for (const queue of queues) {
        if (!room()) break
        let entry = queue.shift()
        while (entry && keysOf(entry).some((key) => seen.has(key))) entry = queue.shift()
        if (!entry) continue
        for (const key of keysOf(entry)) seen.add(key)
        added.push({ ...entry, loadedOn: day })
      }
    }
  }

  const items = [...added, ...stored].slice(0, NEWS_KEEP)
  if (added.length) await env.PHOTOS.put(NEWS_KEY, JSON.stringify(items))
  return { added: added.length, today: today + added.length, items, failed }
}
