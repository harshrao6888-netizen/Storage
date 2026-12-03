import { useId, useRef, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { NAME_MAX_LENGTH, validateItemName } from '@/features/drive/drive-item'

interface NameDialogProps {
  open: boolean
  title: string
  description: string
  label: string
  submitLabel: string
  initialName: string
  /** Characters [0, selectEnd) are selected when the dialog opens. */
  selectEnd?: number
  /** Resolve with an error message to keep the dialog open, or null on success. */
  onSubmit: (name: string) => Promise<string | null>
  onClose: () => void
}

function NameForm({
  title,
  description,
  label,
  submitLabel,
  initialName,
  selectEnd,
  onSubmit,
  onClose,
}: Omit<NameDialogProps, 'open'>) {
  const inputId = useId()
  const errorId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const [name, setName] = useState(initialName)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (pending) return
    const invalid = validateItemName(name)
    if (invalid) {
      setError(invalid)
      inputRef.current?.focus()
      return
    }
    setPending(true)
    setError(null)
    const failure = await onSubmit(name.trim())
    setPending(false)
    if (failure) {
      setError(failure)
      inputRef.current?.focus()
    }
  }

  return (
    <DialogContent
      onOpenAutoFocus={(event) => {
        event.preventDefault()
        const input = inputRef.current
        if (!input) return
        input.focus()
        input.setSelectionRange(0, selectEnd ?? input.value.length)
      }}
    >
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      <form noValidate onSubmit={(event) => void submit(event)} className="grid gap-4">
        <div className="grid gap-1.5">
          <label htmlFor={inputId} className="text-sm font-medium">
            {label}
          </label>
          <Input
            ref={inputRef}
            id={inputId}
            value={name}
            maxLength={NAME_MAX_LENGTH + 50}
            autoComplete="off"
            spellCheck={false}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            onChange={(event) => {
              setName(event.target.value)
              if (error) setError(null)
            }}
          />
          {error ? (
            <p id={errorId} role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? 'Saving…' : submitLabel}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  )
}

/** Small dialog with a single, validated name field (rename / new folder). */
export function NameDialog({ open, onClose, ...props }: NameDialogProps) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      {open ? <NameForm onClose={onClose} {...props} /> : null}
    </Dialog>
  )
}
