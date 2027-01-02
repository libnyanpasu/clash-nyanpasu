import { motion, useReducedMotion } from 'motion/react'
import { ComponentProps, useEffect, useRef, useState } from 'react'
import { cn } from '@nyanpasu/utils'
import { M3E_MOTION } from './m3e-motion'

export function AnimatedItem({
  className,
  transition,
  ...props
}: ComponentProps<typeof motion.div>) {
  const reducedMotion = useReducedMotion()

  return (
    <motion.div
      className={cn('overflow-hidden', className)}
      initial={{
        height: 0,
        opacity: 0,
      }}
      animate={{
        height: 'auto',
        opacity: 1,
      }}
      exit={{
        height: 0,
        opacity: 0,
      }}
      transition={
        reducedMotion
          ? M3E_MOTION.instant
          : (transition ?? {
              height: {
                duration: 0.2,
                ease: 'easeInOut',
              },
              opacity: {
                duration: 0.15,
              },
            })
      }
      {...props}
    />
  )
}

/**
 * Follows its content to a new height when the content changes in place, such
 * as a text that starts to wrap. Renders spans, so it may stand inside text.
 */
export function AnimatedHeight({
  className,
  children,
  ...props
}: ComponentProps<'span'>) {
  const reducedMotion = useReducedMotion()
  const contentRef = useRef<HTMLSpanElement>(null)
  const [size, setSize] = useState<{
    height: number
    width: number
    isReflow: boolean
  } | null>(null)

  useEffect(() => {
    const content = contentRef.current

    if (!content) {
      return
    }

    const observer = new ResizeObserver(([entry]) => {
      const box = entry?.borderBoxSize[0]

      if (!box) {
        return
      }

      const { blockSize: height, inlineSize: width } = box

      // A new width is the window being resized: easing would trail behind it.
      setSize((previous) => ({
        height,
        width,
        isReflow: previous?.width !== width,
      }))
    })
    observer.observe(content)

    return () => observer.disconnect()
  }, [])

  return (
    <span
      data-slot="animated-height"
      className={cn('block', className)}
      {...props}
    >
      <motion.span
        className="block overflow-hidden"
        initial={false}
        animate={{ height: size?.height ?? 'auto' }}
        transition={
          reducedMotion || !size || size.isReflow
            ? M3E_MOTION.instant
            : { duration: 0.2, ease: 'easeInOut' }
        }
      >
        <span ref={contentRef} className="block">
          {children}
        </span>
      </motion.span>
    </span>
  )
}
