/** Sample data sets: everything filled in, a first launch, and failures. */
export const DEMO_SCENARIOS = ['default', 'empty', 'error'] as const

export type DemoScenario = (typeof DEMO_SCENARIOS)[number]
