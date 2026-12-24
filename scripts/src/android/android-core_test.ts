import assert from 'node:assert/strict'
import { test } from 'node:test'
import { verifyAndroidElf } from './android-core.ts'
import { elf } from './fake-elf.ts'

test('verifyAndroidElf accepts only binaries Android can load', () => {
  verifyAndroidElf(elf('/system/bin/linker64'), 'server')
  verifyAndroidElf(elf(), 'mihomo', { allowStatic: true })
  assert.throws(() => verifyAndroidElf(elf(), 'server'), /statically linked/)
  for (const interpreter of [
    '/lib/ld-musl-aarch64.so.1',
    '/lib/ld-linux-aarch64.so.1',
  ]) {
    assert.throws(
      () => verifyAndroidElf(elf(interpreter), 'server'),
      /not an Android binary/,
    )
  }
  assert.throws(
    () => verifyAndroidElf(elf('/system/bin/linker64', 62), 'server'),
    /not an aarch64 ELF/,
  )
  assert.throws(
    () => verifyAndroidElf(Buffer.from('#!/bin/sh\n'), 'server'),
    /not an aarch64 ELF/,
  )
})
