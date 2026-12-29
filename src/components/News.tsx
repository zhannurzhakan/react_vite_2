import { useEffect, useState } from 'react'
import type { PublicNews } from '../../shared/news'
import { Spinner } from '@/components/ui/spinner'

/** Страница «Новости» для посетителей: только переписанные тексты со ссылкой на источник. */
export default function News() {
  const [items, setItems] = useState<PublicNews[] | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    document.title = 'Новости — Ёлкино'
    fetch('/api/news')
      .then((response) => (response.ok ? response.json() : Promise.reject()))
      .then(
        (body: { items: PublicNews[] }) => setItems(body.items),
        () => setFailed(true),
      )
  }, [])

  return (
    <main className="mx-auto grid max-w-180 gap-6 px-3 py-6 sm:px-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">Новости</h1>
        <a href="/" className="text-sm underline underline-offset-4">
          В магазин
        </a>
      </div>

      {failed ? (
        <p role="alert">Не удалось загрузить новости. Обновите страницу.</p>
      ) : !items ? (
        <Spinner className="size-8" aria-label="Загрузка новостей" />
      ) : items.length === 0 ? (
        <p className="text-muted-foreground">
          Пока новостей нет. Скоро здесь появятся заметки о ёлочных игрушках и новогоднем декоре.
        </p>
      ) : (
        <ul className="grid gap-6">
          {items.map((item) => (
            <li key={item.id} className="grid gap-1 break-words">
              <h2 className="text-lg font-semibold">{item.title}</h2>
              <p className="whitespace-pre-line">{item.text}</p>
              <p className="text-sm text-muted-foreground">
                {new Date(item.publishedAt).toLocaleDateString('ru-RU')} · Источник:{' '}
                <a
                  href={item.link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline underline-offset-4"
                >
                  {item.source}
                </a>
              </p>
            </li>
          ))}
        </ul>
      )}
    </main>
  )
}
