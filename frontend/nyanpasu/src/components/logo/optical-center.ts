import { cva } from 'class-variance-authority'

/**
 * Optical centering for the cat, on an element as tall as the cat: the logo,
 * or an icon drawn from it. Its mass sits left of and below its bounding box
 * center (the ears and tail are thin; the silhouette's centroid is at 44%,
 * 58%), so a geometric center looks off. Shift it toward the centroid's
 * mirror, a little less vertically because the outlined face reads lighter
 * than a fill.
 */
export const catOpticalCenterVariants = cva(
  'translate-x-[5%] -translate-y-[6%]',
)
