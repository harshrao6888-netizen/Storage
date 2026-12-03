import { themeOptions } from '@/components/layout/theme-options'
import { useTheme } from '@/hooks/useTheme'
import { cn } from '@/lib/utils'

export function ThemeSelector() {
  const { theme, setTheme } = useTheme()
  return (
    <div role="radiogroup" aria-label="Theme" className="grid grid-cols-3 gap-2 sm:max-w-md">
      {themeOptions.map(({ value, label, icon: Icon }) => {
        const selected = theme === value
        return (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => setTheme(value)}
            className={cn(
              'flex flex-col items-center gap-2 rounded-xl border px-3 py-4 text-sm font-medium transition-colors outline-none',
              'hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50',
              selected ? 'border-foreground/40 bg-muted' : 'text-muted-foreground',
            )}
          >
            <Icon aria-hidden="true" className="size-5" />
            {label}
          </button>
        )
      })}
    </div>
  )
}
