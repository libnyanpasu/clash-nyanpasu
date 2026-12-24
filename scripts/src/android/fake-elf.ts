/** A header-only ELF, with a `PT_INTERP` segment when an interpreter is given. */
export function elf(interpreter?: string, machine = 183): Buffer {
  const text = interpreter ? Buffer.from(`${interpreter}\0`) : Buffer.alloc(0)
  const header = Buffer.alloc(64 + 56)
  header.write('\x7fELF', 'latin1')
  header[4] = 2
  header[5] = 1
  header.writeUInt16LE(machine, 18)
  header.writeBigUInt64LE(64n, 32)
  header.writeUInt16LE(56, 54)
  header.writeUInt16LE(1, 56)
  header.writeUInt32LE(interpreter ? 3 : 1, 64)
  header.writeBigUInt64LE(BigInt(header.length), 64 + 8)
  header.writeBigUInt64LE(BigInt(text.length), 64 + 32)
  return Buffer.concat([header, text])
}
