import { RefreshCwIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { NEWS_PER_DAY, newsSources, type LoadedNews, type NewsRun } from '../../shared/news'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { loadedNews, refreshNews } from '../studioApi'

const date = (iso: string) => new Date(iso).toLocaleDateString('ru-RU')

function summary({ added, today, failed }: NewsRun) {
  const parts = [
    added
      ? `Добавлено: ${added}.`
      : today >= NEWS_PER_DAY
        ? 'Дневной лимит уже выбран.'
        : 'Новых подходящих материалов нет.',
    `Сегодня загружено ${today} из ${NEWS_PER_DAY}.`,
  ]
  if (failed.length) parts.push(`Не открылись ленты: ${failed.join(', ')}.`)
  return parts.join(' ')
}

/** Новости для владельца: кнопка загрузки и то, что пришло из лент. */
export function StudioNews({ password }: { password: string }) {
  const [items, setItems] = useState<LoadedNews[]>([])
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')

  useEffect(() => {
    loadedNews(password).then(
      (body) => setItems(body.items),
      (caught: Error) => setStatus(caught.message),
    )
  }, [password])

  const refresh = async () => {
    setBusy(true)
    setStatus('')
    try {
      const run = await refreshNews(password)
      setItems(run.items)
      setStatus(summary(run))
    } catch (caught) {
      setStatus((caught as Error).message)
    }
    setBusy(false)
  }

  return (
    <section aria-labelledby="studio-news" className="grid gap-2 rounded-md border p-3 text-sm">
      <h2 id="studio-news" className="text-lg font-semibold">
        Новости
      </h2>
      <p className="text-muted-foreground">
        Из лент {newsSources.map((source) => source.name).join(', ')}: не больше {NEWS_PER_DAY} в
        день, по кнопке и каждое утро по расписанию. Посетители эти тексты не видят, пока они не
        переписаны.
      </p>
      <Button variant="outline" className="justify-self-start" disabled={busy} onClick={refresh}>
        {busy ? <Spinner /> : <RefreshCwIcon />}
        Загрузить свежие новости
      </Button>
      {status && <p role="status">{status}</p>}
      {items.length > 0 && (
        <details>
          <summary className="cursor-pointer">Загружено из лент: {items.length}</summary>
          <ul className="mt-2 grid gap-3">
            {items.map((item) => (
              <li key={item.id} className="grid gap-1 break-words">
                <a
                  href={item.link}
                  target="_blank"
                  rel="noopener noreferrer"
                  lang="en"
                  className="font-medium underline underline-offset-4"
                >
                  {item.title}
                </a>
                <p className="text-muted-foreground">
                  {item.source} · {date(item.publishedAt)}
                </p>
                <p lang="en">{item.summary}</p>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}
