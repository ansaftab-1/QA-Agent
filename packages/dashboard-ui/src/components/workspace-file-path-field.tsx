import { Info } from 'lucide-react'

import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

export interface WorkspaceFilePathFieldProps {
  label: string
  helpText: string
  note: string
  placeholder: string
  value: string
  resolvedPath: string
  error: string | null
  inputClassName?: string
  onChange: (value: string) => void
}

export function WorkspaceFilePathField({
  label,
  helpText,
  note,
  placeholder,
  value,
  resolvedPath,
  error,
  inputClassName,
  onChange,
}: WorkspaceFilePathFieldProps) {
  const hasError = !!value && !!error
  const trimmed = value.trim()
  const showResolvedHint = !hasError && !!resolvedPath && !!trimmed && resolvedPath !== trimmed

  return (
    <div className="px-4 pt-3">
      <div className="rounded-md border bg-muted/15 px-3 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <Label className="flex items-center gap-1 text-xs font-medium">
            {label}{' '}
            <Tooltip>
              <TooltipTrigger asChild>
                <Info className="h-3 w-3 text-muted-foreground/40 hover:text-muted-foreground/70 transition-colors cursor-help" />
              </TooltipTrigger>
              <TooltipContent className="max-w-[250px] text-[13px]">
                {helpText}
              </TooltipContent>
            </Tooltip>
          </Label>
          <span className="text-[11px] text-muted-foreground">{note}</span>
        </div>
        <Input
          placeholder={placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={cn(
            'mt-2 max-w-md',
            inputClassName,
            hasError && 'border-red-500 focus-visible:ring-red-500',
          )}
        />
        {hasError ? (
          <p className="mt-1 text-xs text-red-500">{error}</p>
        ) : showResolvedHint ? (
          <p className="mt-1 font-mono text-[11px] text-muted-foreground">
            Will save as: {resolvedPath}
          </p>
        ) : null}
      </div>
    </div>
  )
}
