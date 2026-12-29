// «Новости»: общие для сайта и Worker источники и форматы.

export const NEWS_PER_DAY = 3

/** Зарубежные ленты про ёлки, игрушки и новогодний декор */
export const newsSources = [
  {
    id: 'homesandgardens',
    name: 'Homes & Gardens',
    feed: 'https://www.homesandgardens.com/feeds/tag/christmas',
  },
  { id: 'dezeen', name: 'Dezeen', feed: 'https://www.dezeen.com/tag/christmas/feed/' },
  { id: 'idealhome', name: 'Ideal Home', feed: 'https://www.idealhome.co.uk/feeds/tag/christmas' },
] as const

/** Как запись пришла из ленты: только текст, без фото. Посетителям не отдаётся. */
export interface LoadedNews {
  id: string
  /** Название источника */
  source: string
  title: string
  summary: string
  link: string
  publishedAt: string
  /** День загрузки по Астане, ГГГГ-ММ-ДД: по нему считается дневной лимит */
  loadedOn: string
  /** Наш переписанный текст. Пока его нет, новость не видна на сайте. */
  rewritten?: { title: string; text: string }
}

/** Что видит посетитель */
export interface PublicNews {
  id: string
  title: string
  text: string
  source: string
  link: string
  publishedAt: string
}

export interface NewsRun {
  added: number
  /** Сколько уже загружено за сегодня */
  today: number
  items: LoadedNews[]
  /** Источники, ленты которых не открылись */
  failed: string[]
}
