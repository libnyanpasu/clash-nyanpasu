/** Generated clients name `get_ipsb_asn` as `getIpsbAsn`. */
export function toClientMethod(method: string): string {
  return method.replace(/_([a-z0-9])/g, (_, letter: string) =>
    letter.toUpperCase(),
  )
}
