import type { CheckAnswer } from '../../shared/studio'

/** Ответы проверки под картинкой. */
export function Answers({ answers }: { answers: CheckAnswer[] }) {
  return (
    <ul aria-label="Результат проверки" aria-live="polite" className="grid gap-1 text-sm">
      {answers.map((item, i) => (
        <li key={i}>
          {item.question}{' '}
          <strong className={item.answer === 'нет' ? 'text-destructive' : undefined}>
            {item.answer}
          </strong>
          . <span className="text-muted-foreground">{item.why}</span>
        </li>
      ))}
    </ul>
  )
}
