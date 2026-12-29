import { Answers } from './Answers'
import { Badge } from '@/components/ui/badge'
import { Spinner } from '@/components/ui/spinner'
import { bestVariants, yesCount, type Branch } from '../tournament'

interface Props {
  branches: Branch[]
  /** Номер картинки в списке версий ниже */
  versionNumber: (id: string) => number
  running: boolean
}

export function Tournament({ branches, versionNumber, running }: Props) {
  // Отмечаем лучшую, только когда обе ветки закончили: иначе отметка прыгает
  const best = running ? null : bestVariants(branches)
  const numbers = best?.ids.map(versionNumber).sort((a, b) => a - b) ?? []

  return (
    <section aria-labelledby="tournament" className="grid gap-3">
      <h2 id="tournament" className="text-lg font-semibold">
        Турнир
      </h2>
      {numbers.length > 0 && (
        <p role="status" className="text-sm font-medium">
          {numbers.length === 1
            ? `Лучшая по числу «да» (${best!.top}): версия ${numbers[0]}.`
            : `Поровну по числу «да» (${best!.top}): версии ${numbers.join(', ')}. Выберите из них сами.`}
        </p>
      )}
      <div className="grid items-start gap-4 md:grid-cols-2">
        {branches.map((branch) => (
          <div key={String(branch.improved)} className="grid gap-3">
            <h3 className="font-medium">
              {branch.improved ? 'Ветка Б: промпт поправил ИИ' : 'Ветка А: ваш промпт'}
            </h3>
            <ol className="grid gap-3">
              {branch.variants.map((variant, i) => {
                const isBest = best?.ids.includes(variant.version.id)
                return (
                  <li
                    key={variant.version.id}
                    className={`grid gap-2 rounded-md border p-3 text-sm break-words ${isBest ? 'border-primary ring-2 ring-primary' : ''}`}
                  >
                    <img
                      src={variant.version.url}
                      alt={`Ветка ${branch.improved ? 'Б' : 'А'}, вариант ${i + 1}`}
                      className="aspect-square w-full rounded-md object-contain"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="font-medium">
                        Вариант {i + 1} · версия {versionNumber(variant.version.id)}
                      </h4>
                      {isBest && <Badge>Лучшая</Badge>}
                    </div>
                    <p className="whitespace-pre-line">{variant.version.prompt}</p>
                    {variant.answers ? (
                      <details>
                        <summary className="cursor-pointer font-medium">
                          «да»: {yesCount(variant.answers)} из {variant.answers.length}
                        </summary>
                        <div className="pt-2">
                          <Answers answers={variant.answers} />
                        </div>
                      </details>
                    ) : (
                      <p className="text-muted-foreground">
                        {branch.status ? 'Проверяем…' : 'Не проверено'}
                      </p>
                    )}
                    {variant.added && (
                      <>
                        <p>
                          <strong>Что не так:</strong> {variant.problem}
                        </p>
                        <p>
                          <strong>Дописано в следующий:</strong> {variant.added}
                        </p>
                      </>
                    )}
                  </li>
                )
              })}
            </ol>
            {branch.status && (
              <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
                <Spinner />
                {branch.status}
              </p>
            )}
            {branch.error && (
              <p role="alert" className="text-sm text-destructive">
                Ветка остановилась: {branch.error}
              </p>
            )}
          </div>
        ))}
      </div>
    </section>
  )
}
