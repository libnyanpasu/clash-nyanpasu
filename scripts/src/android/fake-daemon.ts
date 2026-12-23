/** Stands in for the daemon and the core in the host tests of the Android shell scripts. */

import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

// The daemon starts the core found in `--nyanpasu-app-dir`, then waits.
const FAKE_SOURCE = `
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
int main(int argc, char **argv) {
  if (getenv("FAKE_IGNORE_TERM")) signal(SIGTERM, SIG_IGN);
  if (getenv("FAKE_EXIT")) return 1;
  for (int i = 1; i + 1 < argc; i++)
    if (!strcmp(argv[i], "--nyanpasu-app-dir") && fork() == 0) {
      char core[4096];
      snprintf(core, sizeof core, "%s/mihomo", argv[i + 1]);
      execl(core, core, (char *)0);
      return 1;
    }
  for (int i = 1; i < argc; i++) printf("%s ", argv[i]);
  printf("\\nHOME=%s TMPDIR=%s SSL_CERT_DIR=%s\\n", getenv("HOME"),
         getenv("TMPDIR"), getenv("SSL_CERT_DIR"));
  fflush(stdout);
  for (;;) pause();
}
`

export const supported =
  process.platform === 'linux' && spawnSync('cc', ['--version']).status === 0

export async function waitFor<T>(
  probe: () => T | undefined | false | Promise<T | undefined>,
): Promise<T> {
  const deadline = Date.now() + 10_000
  for (;;) {
    const value = await probe()
    if (value) return value
    if (Date.now() > deadline) throw new Error('timed out')
    await delay(100)
  }
}

export function alive(pid: number): boolean {
  try {
    // A zombie is dead for these tests.
    return !/\) Z /.test(readFileSync(`/proc/${pid}/stat`, 'utf8'))
  } catch {
    return false
  }
}

/** Compiles the program in a new temporary directory and returns its path. */
export async function buildFakeDaemon(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'nyanpasu-fake-'))
  const fake = path.join(directory, 'fake')
  await writeFile(`${fake}.c`, FAKE_SOURCE)
  execFileSync('cc', ['-o', fake, `${fake}.c`])
  return fake
}
