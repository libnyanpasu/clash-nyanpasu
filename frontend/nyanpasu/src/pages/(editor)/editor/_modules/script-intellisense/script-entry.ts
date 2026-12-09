/**
 * The type the script template annotates its entry function with
 * (`/** @type {config} *\/ export default function (profile)`). Without it
 * the name is unresolved and `profile` is `any`, so the template gets no
 * completion for the Clash config it receives.
 */
export const SCRIPT_ENTRY_DTS = `
/** A profile script: receives the Clash config and returns the one to use. */
type config = (profile: ClashConfig) => ClashConfig | Promise<ClashConfig>
`
