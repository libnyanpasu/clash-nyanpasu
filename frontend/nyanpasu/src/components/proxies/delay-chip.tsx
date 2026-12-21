import { animate, useReducedMotion } from 'motion/react'
import { ComponentProps, useEffect, useRef, useState } from 'react'
import { cn } from '@nyanpasu/utils'

function delayToneClass(delay: number): string {
  if (delay > 300) return 'text-error'
  if (delay > 100) return 'text-warn'
  return 'text-ok'
}

export default function DelayChip({
  delay,
  className,
  ...props
}: Omit<ComponentProps<'span'>, 'children'> & {
  delay: number
}) {
  const reducedMotion = Boolean(useReducedMotion())
  const [displayed, setDisplayed] = useState(delay)
  const prevRef = useRef(delay)

  useEffect(() => {
    const from = prevRef.current
    prevRef.current = delay
    if (reducedMotion || from === delay) {
      setDisplayed(delay)
      return
    }

    const controls = animate(from, delay, {
      duration: 0.48,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (latest) => setDisplayed(Math.round(latest)),
    })

    return () => controls.stop()
  }, [delay, reducedMotion])

  return (
    <span
      className={cn(
        'text-center font-mono text-[10px] leading-none font-medium tabular-nums',
        delayToneClass(delay),
        className,
      )}
      data-slot="proxy-node-delay"
      {...props}
    >
      {displayed} ms
    </span>
  )
}
