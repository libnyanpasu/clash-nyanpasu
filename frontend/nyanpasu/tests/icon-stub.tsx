import type { SVGProps } from 'react'

// Keep ~icons imports cheap. Compiler tests opt in via virtual:icons.
const IconStub: (props: SVGProps<SVGSVGElement>) => null = () => null

export default IconStub
