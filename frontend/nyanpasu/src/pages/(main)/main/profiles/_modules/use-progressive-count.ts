import { useEffect, useRef, useState, useTransition } from 'react'
import { usePageEntered } from '@/components/router/animated-outlet'

/** Cards per transition when shown without a slide, vs paced post-slide entry. */
const STATIC_BATCH = 6
const SLIDE_BATCH = 2

/**
 * How many of `total` cards to render. Mounting every card in the router's
 * synchronous update makes opening a page one long task, so the page waits for
 * any active slide transition to complete (`usePageEntered`) and paces each
 * batch across animation frames so WebKit paints smoothly between batches.
 */
export function useProgressiveCount(total: number) {
  const entered = usePageEntered()
  const enteredOnMountRef = useRef(entered)
  const [count, setCount] = useState(0)
  const [, startTransition] = useTransition()

  useEffect(() => {
    if (!entered || count >= total) {
      return
    }

    if (enteredOnMountRef.current) {
      startTransition(() => setCount(count + STATIC_BATCH))
      return
    }

    const frame = requestAnimationFrame(() => {
      startTransition(() => setCount(count + SLIDE_BATCH))
    })
    return () => cancelAnimationFrame(frame)
  }, [entered, count, total])

  return Math.min(count, total)
}
