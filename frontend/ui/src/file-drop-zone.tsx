import { cva, type VariantProps } from 'class-variance-authority'
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ComponentProps,
  type DragEvent,
  type KeyboardEvent,
  type RefObject,
} from 'react'
import { cn } from '@nyanpasu/utils'

function extractFileName(value?: string | null): string | null {
  if (!value) {
    return null
  }

  return value.split(/[/\\]/).at(-1) || null
}

function isAcceptedFile(file: File, accept: string[]): boolean {
  if (accept.length === 0) {
    return true
  }

  const lowerName = file.name.toLowerCase()
  const lowerType = file.type.toLowerCase()

  return accept.some((entry) => {
    const normalized = entry.trim().toLowerCase()
    if (!normalized || normalized === '*' || normalized === '*/*') {
      return true
    }

    if (normalized.startsWith('.')) {
      return lowerName.endsWith(normalized)
    }

    if (normalized.endsWith('/*')) {
      return lowerType.startsWith(normalized.slice(0, -1))
    }

    return lowerType === normalized
  })
}

const FileDropZoneContext = createContext<{
  isDragging: boolean
  isLoading: boolean
  fileName: string | null
  accept: string[]
  disabled: boolean
  fileInputRef: RefObject<HTMLInputElement | null>
  handleClick: () => void
} | null>(null)

const useFileDropZoneContext = () => {
  const context = useContext(FileDropZoneContext)

  if (!context) {
    throw new Error('FileDropZone components must be used within FileDropZone')
  }

  return context
}

export const useFileDropZone = () => useFileDropZoneContext()

export const fileDropZoneVariants = cva(
  [
    'relative flex min-h-24 flex-col items-center justify-center gap-2',
    'rounded-large border border-dashed p-5',
    'text-on-surface transition-colors duration-200 motion-reduce:transition-none',
    'cursor-pointer outline-none select-none',
    'focus-visible:outline-primary focus-visible:outline-2 focus-visible:outline-offset-2',
  ],
  {
    variants: {
      variant: {
        default: [
          'border-outline-variant bg-surface-container-low/50',
          'hover:border-primary/60 hover:bg-on-surface/8',
        ],
        outline: [
          'border-outline-variant bg-surface',
          'hover:border-primary/60 hover:bg-on-surface/8',
        ],
      },
      isDragging: {
        true: 'border-primary bg-primary-container/24',
        false: '',
      },
      disabled: {
        true: 'cursor-not-allowed opacity-38',
        false: '',
      },
    },
    compoundVariants: [
      {
        disabled: true,
        className: 'hover:border-outline-variant hover:bg-transparent',
      },
    ],
    defaultVariants: {
      variant: 'default',
      isDragging: false,
      disabled: false,
    },
  },
)

export type FileDropZoneVariants = VariantProps<typeof fileDropZoneVariants>

export interface FileDropZoneProps
  extends
    Omit<
      ComponentProps<'div'>,
      | 'onChange'
      | 'onDragEnter'
      | 'onDragLeave'
      | 'onDragOver'
      | 'onDrop'
      | 'onClick'
    >,
    FileDropZoneVariants {
  value?: string | null
  onChange?: (filePath: string) => void
  onFileRead?: (content: string) => void
  accept: string[]
  /**
   * Whether the system's picker is narrowed to `accept`. Turn it off where the
   * picker cannot match extensions; the caller then validates the choice.
   */
  filterPicker?: boolean
  disabled?: boolean
}

export function FileDropZone({
  value,
  onChange,
  onFileRead,
  accept,
  filterPicker = true,
  className,
  disabled = false,
  variant,
  children,
  onKeyDown,
  ...props
}: FileDropZoneProps) {
  const [isDragging, setIsDragging] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [fileName, setFileName] = useState<string | null>(() =>
    extractFileName(value),
  )
  const fileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setFileName(extractFileName(value))
  }, [value])

  const handleFile = async (filePath: string, file: File) => {
    if (disabled) return

    try {
      setIsLoading(true)

      const content = await file.text()

      if (onFileRead) {
        onFileRead(content)
      }

      onChange?.(filePath)
      setFileName(extractFileName(file.name || filePath))
    } catch (error) {
      console.error('Failed to read file:', error)
    } finally {
      setIsLoading(false)
    }
  }

  const handleDragEnter = (e: DragEvent<HTMLDivElement>) => {
    if (disabled) return
    e.preventDefault()
    e.stopPropagation()
    setIsDragging(true)
  }

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (disabled) return
    e.preventDefault()
    e.stopPropagation()

    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setIsDragging(false)
    }
  }

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (disabled) return
    e.preventDefault()
    e.stopPropagation()
  }

  const handleDrop = async (e: DragEvent<HTMLDivElement>) => {
    if (disabled) return
    e.preventDefault()
    e.stopPropagation()
    setIsDragging(false)

    const files = e.dataTransfer.files
    if (files.length === 0) return

    const file = files[0]

    if (!isAcceptedFile(file, accept)) {
      return
    }

    const filePath = (file as File & { path?: string }).path

    await handleFile(filePath ?? file.name, file)
  }

  const handleClick = () => {
    if (disabled || isLoading) {
      return
    }

    fileInputRef.current?.click()
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    onKeyDown?.(e)
    if (e.defaultPrevented || disabled) return

    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      handleClick()
    }
  }

  const handleFileInputChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files
    if (!files || files.length === 0) return

    const file = files[0]
    const filePath = (file as File & { path?: string }).path

    await handleFile(filePath ?? file.name, file)

    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
  }

  return (
    <FileDropZoneContext.Provider
      value={{
        isDragging,
        isLoading,
        fileName,
        accept,
        disabled,
        fileInputRef,
        handleClick,
      }}
    >
      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-disabled={disabled || undefined}
        data-dragging={isDragging ? 'true' : undefined}
        className={cn(
          fileDropZoneVariants({
            variant,
            isDragging,
            disabled,
          }),
          className,
        )}
        data-slot="file-drop-zone"
        onDragEnter={handleDragEnter}
        onDragLeave={handleDragLeave}
        onDragOver={handleDragOver}
        onDrop={handleDrop}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
        {...props}
      >
        <input
          data-slot="file-drop-zone-input"
          ref={fileInputRef}
          type="file"
          accept={filterPicker ? accept.join(',') : undefined}
          className="hidden"
          onChange={handleFileInputChange}
          disabled={disabled}
        />

        {children}
      </div>
    </FileDropZoneContext.Provider>
  )
}

export function FileDropZoneLoading(props: ComponentProps<'div'>) {
  const { isLoading } = useFileDropZoneContext()

  if (!isLoading) {
    return null
  }

  return <div data-slot="file-drop-zone-loading" {...props} />
}

export function FileDropZonePlaceholder(props: ComponentProps<'div'>) {
  const { isLoading, fileName } = useFileDropZoneContext()

  if (isLoading || fileName) {
    return null
  }

  return <div data-slot="file-drop-zone-placeholder" {...props} />
}

export function FileDropZoneFileSelected({
  children,
  ...props
}: ComponentProps<'div'>) {
  const { fileName } = useFileDropZoneContext()

  if (!fileName) {
    return null
  }

  return (
    <div data-slot="file-drop-zone-file-selected" {...props}>
      {children ?? fileName}
    </div>
  )
}
