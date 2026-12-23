import type { TunStack } from '@nyanpasu/rpc/types'

/** Product names of the TUN stacks, the same in every language. */
export const TUN_STACK_LABELS: Record<TunStack, string> = {
  system: 'System',
  gvisor: 'gVisor',
  mixed: 'Mixed',
  // mihomo's own stack, not the MIPS processor architecture.
  mips: 'Mips (Mihomo IP Stack)',
}
