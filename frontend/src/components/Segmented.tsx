import { ReactNode } from 'react'

/** A small segmented control (radio group): theme, language, the installer's system. */
export default function Segmented<T extends string>({ label, value, options, onChange }: {
  label   : string
  value   : T
  options : { value: T; label: string; icon: ReactNode }[]
  onChange: (value: T) => void
}) {
  return (
    <div>
      <div className="mb-1.5 text-[12px] text-slate-500 dark:text-slate-400">{label}</div>
      <div role="radiogroup" aria-label={label} className="flex gap-0.5 rounded-lg bg-surface p-0.5 dark:bg-surface-dark">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={value === o.value}
            onClick={() => onChange(o.value)}
            className={`flex flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-[12px] transition ${value === o.value
              ? 'bg-surface-card font-semibold shadow-sm dark:bg-surface-card-dark'
              : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'}`}
          >
            <span aria-hidden="true">{o.icon}</span>{o.label}
          </button>
        ))}
      </div>
    </div>
  )
}
