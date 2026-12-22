import ContentCopy from '~icons/material-symbols/content-copy-rounded'
import ContentCut from '~icons/material-symbols/content-cut-rounded'
import ContentPaste from '~icons/material-symbols/content-paste-rounded'
import {
  Children,
  cloneElement,
  ComponentProps,
  createContext,
  PropsWithChildren,
  ReactElement,
  ReactNode,
  Ref,
  RefCallback,
  RefObject,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { createPortal } from 'react-dom'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from '@nyanpasu/ui/context-menu'
import {
  LauncherMenuGroup,
  launcherMenuRowClassName,
} from '@nyanpasu/ui/launcher-menu'
import { m } from '@/paraglide/messages'
import { readClipboardText, writeClipboardText } from '@/utils/clipboard'

type ContextMenuVariant = ComponentProps<typeof ContextMenuContent>['variant']

type ContextMenuRegistryValue = {
  registerElement: (
    el: Element,
    getChildren: () => ReactNode,
    getVariant?: () => ContextMenuVariant,
  ) => void
  unregisterElement: (el: Element) => void
}

const ContextMenuRegistryContext =
  createContext<ContextMenuRegistryValue | null>(null)

const useContextMenuRegistry = () => {
  const context = useContext(ContextMenuRegistryContext)

  if (!context) {
    throw new Error(
      'useContextMenuRegistry must be used within a ContextMenuRegistryContext',
    )
  }

  return context
}

export function useRegisterContextMenu<T extends Element>(
  menuChildren: ReactNode,
): RefCallback<T> {
  const { registerElement, unregisterElement } = useContextMenuRegistry()

  const elementRef = useRef<T | null>(null)

  const childrenRef = useRef(menuChildren)

  childrenRef.current = menuChildren

  const getChildren = useCallback(() => childrenRef.current, [])

  return useCallback(
    (el: T | null) => {
      if (elementRef.current) {
        unregisterElement(elementRef.current)
        elementRef.current = null
      }

      if (el) {
        elementRef.current = el
        registerElement(el, getChildren)
      }
    },
    [registerElement, unregisterElement, getChildren],
  )
}

type RegisterContextMenuInternalCtxValue = {
  childrenRef: RefObject<ReactNode>
  variantRef: RefObject<ContextMenuVariant>
  setTriggerEl: (el: Element | null) => void
}

const RegisterContextMenuInternalCtx =
  createContext<RegisterContextMenuInternalCtxValue | null>(null)

const useRegisterContextMenuInternal = () => {
  const ctx = useContext(RegisterContextMenuInternalCtx)

  if (!ctx) {
    throw new Error(
      'RegisterContextMenuTrigger/Content must be used within RegisterContextMenu',
    )
  }

  return ctx
}

export function RegisterContextMenu({ children }: PropsWithChildren) {
  const { registerElement, unregisterElement } = useContextMenuRegistry()

  const triggerElRef = useRef<Element | null>(null)
  const childrenRef = useRef<ReactNode>(null)
  const variantRef = useRef<ContextMenuVariant>(undefined)

  const getChildren = useCallback(() => childrenRef.current, [])
  const getVariant = useCallback(() => variantRef.current, [])

  const setTriggerEl = useCallback(
    (el: Element | null) => {
      if (triggerElRef.current) {
        unregisterElement(triggerElRef.current)
      }
      triggerElRef.current = el
      if (el) {
        registerElement(el, getChildren, getVariant)
      }
    },
    [registerElement, unregisterElement, getChildren, getVariant],
  )

  const value = useMemo(
    () => ({ childrenRef, variantRef, setTriggerEl }),
    [setTriggerEl],
  )

  return (
    <RegisterContextMenuInternalCtx.Provider value={value}>
      {children}
    </RegisterContextMenuInternalCtx.Provider>
  )
}

/**
 * Attaches context-menu registration to its child element.
 *
 * - `asChild` (default `false`): wraps children in a `<span>`.
 * - `asChild={true}`: merges the registration ref directly into the single
 *   child element, preserving any existing ref on it.
 */
export function RegisterContextMenuTrigger({
  children,
  asChild = false,
}: {
  children: ReactElement
  asChild?: boolean
}) {
  const { setTriggerEl } = useRegisterContextMenuInternal()

  // For asChild: keep the child's original ref in a stable container so
  // mergedRef doesn't have it as a dep and stays stable across renders.
  const child = Children.only(children) as ReactElement<{
    ref?: Ref<Element>
  }>
  const originalRefLatest = useRef<Ref<Element> | undefined>(child.props.ref)
  originalRefLatest.current = child.props.ref

  const mergedRef = useCallback(
    (el: Element | null) => {
      setTriggerEl(el)
      const orig = originalRefLatest.current

      if (typeof orig === 'function') {
        orig(el)
      } else if (orig != null) {
        ;(orig as RefObject<Element | null>).current = el
      }
    },
    [setTriggerEl],
  )

  if (asChild) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return cloneElement(child, { ref: mergedRef } as any)
  }

  return <span ref={setTriggerEl}>{children}</span>
}

export function RegisterContextMenuContent({
  children,
  variant,
}: PropsWithChildren<{ variant?: ContextMenuVariant }>) {
  const { childrenRef, variantRef } = useRegisterContextMenuInternal()

  variantRef.current = variant

  // Update the ref synchronously during render so getChildren() always returns
  // the latest JSX when the menu opens (safe — mutating a ref, not state).
  childrenRef.current = children

  useEffect(() => {
    // Also set in the effect body so that React StrictMode's cleanup+re-invoke
    // cycle restores the value after the cleanup sets it to null. Later
    // renders update it above, so it runs on mount and unmount only.
    childrenRef.current = children

    return () => {
      childrenRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [childrenRef])

  return null
}

const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
])

const isEditable = (el: Element | null): boolean => {
  if (!el || !(el instanceof HTMLElement)) {
    return false
  }

  if (el instanceof HTMLTextAreaElement || el.isContentEditable) {
    return true
  }

  if (el instanceof HTMLInputElement) {
    return !NON_TEXT_INPUT_TYPES.has(el.type.toLowerCase())
  }

  return false
}

const isTextSelectable = (el: Element | null): boolean => {
  if (!el) {
    return false
  }

  if (isEditable(el)) {
    return true
  }

  return getComputedStyle(el).userSelect !== 'none'
}

const isNonMouseContextMenuEvent = (event: ReactMouseEvent) =>
  event.nativeEvent instanceof PointerEvent &&
  event.nativeEvent.pointerType !== 'mouse'

const readSelectionSnapshot = () => {
  const selection = window.getSelection()

  return {
    text: selection?.toString() ?? '',
    range:
      selection && selection.rangeCount > 0
        ? selection.getRangeAt(0).cloneRange()
        : null,
  }
}

export default function ContextMenuProvider({
  children,
}: {
  children: ReactElement
}) {
  const [hasSelection, setHasSelection] = useState(false)

  const [editable, setEditable] = useState(false)

  const [customChildren, setCustomChildren] = useState<ReactNode>(null)
  const [customVariant, setCustomVariant] = useState<ContextMenuVariant>()

  const targetRef = useRef<Element | null>(null)

  const [open, setOpen] = useState(false)

  const [selectionRects, setSelectionRects] = useState<
    Array<{ left: number; top: number; width: number; height: number }>
  >([])

  const registryRef = useRef(
    new Map<
      Element,
      { getChildren: () => ReactNode; getVariant?: () => ContextMenuVariant }
    >(),
  )

  const lastTriggerTargetRef = useRef<Element | null>(null)
  const triggerSelectionRef = useRef('')
  const triggerRangeRef = useRef<Range | null>(null)
  const capturedFromPointerDownRef = useRef(false)
  const suppressNextTouchOpenRef = useRef(false)

  const captureTriggerContext = useCallback((target: EventTarget | null) => {
    const selection = readSelectionSnapshot()

    lastTriggerTargetRef.current = target instanceof Element ? target : null
    triggerSelectionRef.current = selection.text
    triggerRangeRef.current = selection.range
  }, [])

  const handlePointerDownCapture = useCallback(
    (event: ReactPointerEvent) => {
      const target = event.target instanceof Element ? event.target : null

      if (event.button === 2) {
        suppressNextTouchOpenRef.current = false
        capturedFromPointerDownRef.current = true
        captureTriggerContext(target)
        return
      }

      if (event.pointerType !== 'mouse') {
        // Leave native touch/pen text selection and drag handles unobstructed.
        if (isTextSelectable(target)) {
          suppressNextTouchOpenRef.current = true
          capturedFromPointerDownRef.current = false
          return
        }

        suppressNextTouchOpenRef.current = false
        capturedFromPointerDownRef.current = true
        captureTriggerContext(target)
        return
      }

      suppressNextTouchOpenRef.current = false
      capturedFromPointerDownRef.current = false
    },
    [captureTriggerContext],
  )

  const handlePointerReleaseCapture = useCallback(() => {
    suppressNextTouchOpenRef.current = false
  }, [])

  const handleContextMenuCapture = useCallback(
    (event: ReactMouseEvent) => {
      const target = event.target instanceof Element ? event.target : null

      // Block Radix from preventing default and opening a modal over native
      // touch selection handles when long-pressing selectable text.
      if (
        (suppressNextTouchOpenRef.current ||
          isNonMouseContextMenuEvent(event)) &&
        event.button !== 2 &&
        isTextSelectable(target)
      ) {
        event.stopPropagation()
        return
      }

      suppressNextTouchOpenRef.current = false

      // Preserve selection captured on pointerdown when the browser clears it
      // before contextmenu fires; still capture keyboard and Ctrl+click opens.
      if (
        !capturedFromPointerDownRef.current ||
        target !== lastTriggerTargetRef.current
      ) {
        captureTriggerContext(target)
      }

      capturedFromPointerDownRef.current = false
    },
    [captureTriggerContext],
  )

  useEffect(() => {
    if (!open || !triggerRangeRef.current) {
      return
    }

    const updateSelectionRects = () => {
      const range = triggerRangeRef.current
      if (!range) {
        return
      }

      const textNodes: Text[] = []
      if (range.commonAncestorContainer.nodeType === Node.TEXT_NODE) {
        textNodes.push(range.commonAncestorContainer as Text)
      } else {
        const walker = document.createTreeWalker(
          range.commonAncestorContainer,
          NodeFilter.SHOW_TEXT,
        )
        let node = walker.nextNode()
        while (node) {
          textNodes.push(node as Text)
          node = walker.nextNode()
        }
      }

      const rects: Array<{
        left: number
        top: number
        width: number
        height: number
      }> = []

      for (const node of textNodes) {
        if (!range.intersectsNode(node)) {
          continue
        }

        const nodeRange = document.createRange()
        const start = range.startContainer === node ? range.startOffset : 0
        const end =
          range.endContainer === node
            ? range.endOffset
            : (node.textContent?.length ?? 0)
        if (start >= end) {
          continue
        }

        nodeRange.setStart(node, start)
        nodeRange.setEnd(node, end)
        rects.push(
          ...Array.from(
            nodeRange.getClientRects(),
            ({ left, top, width, height }) => ({ left, top, width, height }),
          ),
        )
      }

      setSelectionRects(rects)
    }

    updateSelectionRects()

    window.addEventListener('resize', updateSelectionRects)
    window.addEventListener('scroll', updateSelectionRects, true)

    return () => {
      window.removeEventListener('resize', updateSelectionRects)
      window.removeEventListener('scroll', updateSelectionRects, true)
    }
  }, [open])

  const registerElement = useCallback(
    (
      el: Element,
      getChildren: () => ReactNode,
      getVariant?: () => ContextMenuVariant,
    ) => {
      registryRef.current.set(el, { getChildren, getVariant })
    },
    [],
  )

  const unregisterElement = useCallback((el: Element) => {
    registryRef.current.delete(el)
  }, [])

  const handleOpenChange = useCallback((nextOpen: boolean) => {
    if (nextOpen && suppressNextTouchOpenRef.current) {
      return
    }

    setOpen(nextOpen)

    if (!nextOpen) {
      triggerSelectionRef.current = ''
      triggerRangeRef.current = null
      setSelectionRects([])
      return
    }

    capturedFromPointerDownRef.current = false

    const selection = window.getSelection()
    const selectedText = selection?.toString() || triggerSelectionRef.current
    triggerSelectionRef.current = selectedText
    setHasSelection(selectedText.length > 0)

    const active = document.activeElement
    setEditable(isEditable(active))
    targetRef.current = active

    // Traverse up the DOM from the trigger element to find registered children.
    let el: Element | null = lastTriggerTargetRef.current
    let found: ReactNode = null
    let variant: ContextMenuVariant
    while (el) {
      const registered = registryRef.current.get(el)
      if (registered) {
        found = registered.getChildren()
        variant = registered.getVariant?.()
        break
      }
      el = el.parentElement
    }
    setCustomChildren(found)
    setCustomVariant(variant)
  }, [])

  const handleCopy = useCallback(async () => {
    const text = triggerSelectionRef.current

    if (!text) {
      return
    }

    await writeClipboardText(text)
  }, [])

  const handleCut = useCallback(async () => {
    const selection = window.getSelection()
    const text = triggerSelectionRef.current
    const range = triggerRangeRef.current

    if (!text || !editable) {
      return
    }

    await writeClipboardText(text)

    const el = targetRef.current

    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      const start = el.selectionStart ?? 0
      const end = el.selectionEnd ?? 0
      const currentValue = el.value

      const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
        el instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype,
        'value',
      )?.set

      nativeInputValueSetter?.call(
        el,
        currentValue.slice(0, start) + currentValue.slice(end),
      )

      el.dispatchEvent(new Event('input', { bubbles: true }))
      el.setSelectionRange(start, start)
      return
    }

    if (el instanceof HTMLElement && el.isContentEditable && range) {
      range.deleteContents()
      range.collapse(true)
      selection?.removeAllRanges()
      selection?.addRange(range)
    }
  }, [editable])

  const handlePaste = useCallback(async () => {
    try {
      const text = await readClipboardText()
      const el = targetRef.current

      if (el && isEditable(el)) {
        if (
          el instanceof HTMLInputElement ||
          el instanceof HTMLTextAreaElement
        ) {
          const start = el.selectionStart ?? 0
          const end = el.selectionEnd ?? 0
          const currentValue = el.value

          const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
            el instanceof HTMLTextAreaElement
              ? HTMLTextAreaElement.prototype
              : HTMLInputElement.prototype,
            'value',
          )?.set

          nativeInputValueSetter?.call(
            el,
            currentValue.slice(0, start) + text + currentValue.slice(end),
          )

          el.dispatchEvent(new Event('input', { bubbles: true }))

          const newPos = start + text.length
          el.setSelectionRange(newPos, newPos)
        } else {
          const editableEl = el as HTMLElement
          editableEl.focus()

          const selection = window.getSelection()
          if (!selection || selection.rangeCount === 0) {
            return
          }

          const range = selection.getRangeAt(0)
          range.deleteContents()
          range.insertNode(document.createTextNode(text))
          range.collapse(false)
          selection.removeAllRanges()
          selection.addRange(range)
        }
      }
    } catch {
      // Ignore clipboard read failures (e.g. permission denied).
    }
  }, [])

  const launcher = customVariant === 'launcher'

  const itemClassName = launcher ? launcherMenuRowClassName : undefined

  const clipboardItems = (
    <>
      <ContextMenuItem
        className={itemClassName}
        disabled={!hasSelection || !editable}
        onSelect={handleCut}
      >
        <ContentCut className="size-4" />
        <span>{m.common_cut()}</span>
        <ContextMenuShortcut>Ctrl+X</ContextMenuShortcut>
      </ContextMenuItem>

      <ContextMenuItem
        className={itemClassName}
        disabled={!hasSelection}
        onSelect={handleCopy}
      >
        <ContentCopy className="size-4" />
        <span>{m.common_copy()}</span>
        <ContextMenuShortcut>Ctrl+C</ContextMenuShortcut>
      </ContextMenuItem>

      <ContextMenuItem
        className={itemClassName}
        disabled={!editable}
        onSelect={handlePaste}
      >
        <ContentPaste className="size-4" />
        <span>{m.common_paste()}</span>
        <ContextMenuShortcut>Ctrl+V</ContextMenuShortcut>
      </ContextMenuItem>
    </>
  )

  return (
    <ContextMenuRegistryContext.Provider
      value={{ registerElement, unregisterElement }}
    >
      <ContextMenu open={open} onOpenChange={handleOpenChange}>
        <ContextMenuTrigger
          asChild
          onPointerDownCapture={handlePointerDownCapture}
          onPointerUpCapture={handlePointerReleaseCapture}
          onPointerCancelCapture={handlePointerReleaseCapture}
          onContextMenuCapture={handleContextMenuCapture}
        >
          {children}
        </ContextMenuTrigger>

        <ContextMenuContent variant={customVariant} surface="glass">
          {customChildren != null && (
            <>
              {customChildren}

              {!launcher && <ContextMenuSeparator />}
            </>
          )}

          {launcher ? (
            <LauncherMenuGroup>{clipboardItems}</LauncherMenuGroup>
          ) : (
            clipboardItems
          )}
        </ContextMenuContent>
      </ContextMenu>
      {selectionRects.length > 0 &&
        createPortal(
          <div
            aria-hidden="true"
            className="pointer-events-none fixed inset-0"
            style={{ zIndex: 49 }}
          >
            {selectionRects.map((rect) => (
              <div
                key={`${rect.left}:${rect.top}:${rect.width}:${rect.height}`}
                className="bg-primary-container/55 rounded-extra-small absolute"
                style={{
                  left: rect.left,
                  top: rect.top,
                  width: rect.width,
                  height: rect.height,
                }}
              />
            ))}
          </div>,
          document.body,
        )}
    </ContextMenuRegistryContext.Provider>
  )
}
