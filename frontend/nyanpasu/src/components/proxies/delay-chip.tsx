import { animate, useReducedMotion } from 'motion/react'
import { ComponentProps, useEffect, useRef, useState } from 'react'
import { cn } from '@nyanpasu/utils'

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
        'text-[10px]! tabular-nums',
        delay > 0 && 'text-green-500!',
        delay > 100 && 'text-yellow-500!',
        delay > 300 && 'text-orange-500!',
        delay > 500 && 'text-red-500!',
        className,
      )}
      data-slot="proxy-node-delay"
      {...props}
    >
      {displayed} ms
    </span>
  )
}
