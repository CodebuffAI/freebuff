/**
 * The seccomp filter bubblewrap applies to every Linux sponsored command.
 *
 * The run shares the host's network namespace (`--share-net`), and abstract
 * Unix sockets belong to the network namespace rather than to the filesystem,
 * so no bind or tmpfs can hide them. Seccomp cannot read the address a socket
 * connects to, so the filter refuses the sockets themselves:
 *
 *  - `socket(AF_UNIX, ...)`: EPERM. No Unix socket, abstract or path, can be
 *    created, so none can be connected.
 *  - `socketpair(AF_UNIX, SOCK_DGRAM, ...)`: EPERM. A datagram socket can be
 *    re-addressed with `connect` or `sendto`. Stream and seqpacket pairs are
 *    allowed: they are created connected to each other and cannot be pointed
 *    anywhere else, and Node, Bun and Python use them for child stdio.
 *  - `io_uring_setup`: EPERM, the kernel's own answer when io_uring is
 *    disabled. io_uring opens and connects sockets without the syscalls above.
 *  - A syscall made through another ABI (32-bit, or x32 on x86_64) kills the
 *    process: its numbers are not the ones checked here.
 *
 * A processor not listed in {@link SECCOMP_ARCHITECTURES} has no filter, and
 * the caller refuses the run rather than starting it unfiltered.
 */

/** One classic-BPF instruction, `struct sock_filter`. */
export type SeccompInstruction = {
  code: number
  jt: number
  jf: number
  k: number
}

export const SECCOMP_RET_KILL_PROCESS = 0x80000000
export const SECCOMP_RET_ERRNO = 0x00050000
export const SECCOMP_RET_ALLOW = 0x7fff0000
export const EPERM = 1

export const AF_UNIX = 1
export const SOCK_DGRAM = 2
/** `type & SOCK_TYPE_MASK` drops SOCK_NONBLOCK and SOCK_CLOEXEC. */
const SOCK_TYPE_MASK = 0xf
/** x32 syscalls are x86_64 numbers with this bit set. */
const X32_SYSCALL_BIT = 0x40000000

/** `struct seccomp_data`: `nr`, `arch`, then six 64-bit `args`. */
const SECCOMP_DATA_NR = 0
const SECCOMP_DATA_ARCH = 4
/** The low 32 bits of `args[index]` on a little-endian machine. */
const seccompDataArgLow = (index: number) => 16 + 8 * index

const BPF_LD_W_ABS = 0x20
const BPF_ALU_AND_K = 0x54
const BPF_JMP_JEQ_K = 0x15
const BPF_JMP_JGE_K = 0x35
const BPF_RET_K = 0x06

/**
 * Keyed by `process.arch`. Syscall numbers from the kernel's
 * `arch/x86/entry/syscalls/syscall_64.tbl` and asm-generic `unistd.h`.
 */
export const SECCOMP_ARCHITECTURES: Readonly<
  Record<
    string,
    {
      auditArch: number
      hasX32: boolean
      socket: number
      socketpair: number
      ioUringSetup: number
    }
  >
> = Object.freeze({
  x64: {
    auditArch: 0xc000003e, // AUDIT_ARCH_X86_64
    hasX32: true,
    socket: 41,
    socketpair: 53,
    ioUringSetup: 425,
  },
  arm64: {
    auditArch: 0xc00000b7, // AUDIT_ARCH_AARCH64
    hasX32: false,
    socket: 198,
    socketpair: 199,
    ioUringSetup: 425,
  },
})

type Step =
  | { label: string }
  | { op: 'ld'; offset: number }
  | { op: 'and'; k: number }
  | { op: 'jeq' | 'jge'; k: number; then?: string; else?: string }
  | { op: 'ret'; k: number }

/** Resolves labels to BPF's relative forward jumps (an omitted target is the next instruction). */
function assemble(steps: readonly Step[]): SeccompInstruction[] {
  const labels = new Map<string, number>()
  let count = 0
  for (const step of steps) {
    if ('label' in step) labels.set(step.label, count)
    else count++
  }
  const program: SeccompInstruction[] = []
  for (const step of steps) {
    if ('label' in step) continue
    const jump = (label: string | undefined): number => {
      if (label === undefined) return 0
      const target = labels.get(label)
      const offset = target === undefined ? -1 : target - program.length - 1
      if (offset < 0 || offset > 255) throw new Error(`bad jump to ${label}`)
      return offset
    }
    switch (step.op) {
      case 'ld':
        program.push({ code: BPF_LD_W_ABS, jt: 0, jf: 0, k: step.offset })
        break
      case 'and':
        program.push({ code: BPF_ALU_AND_K, jt: 0, jf: 0, k: step.k })
        break
      case 'jeq':
      case 'jge':
        program.push({
          code: step.op === 'jeq' ? BPF_JMP_JEQ_K : BPF_JMP_JGE_K,
          jt: jump(step.then),
          jf: jump(step.else),
          k: step.k,
        })
        break
      case 'ret':
        program.push({ code: BPF_RET_K, jt: 0, jf: 0, k: step.k })
        break
    }
  }
  return program
}

/** The filter for `arch` (a `process.arch` value), or null where none is encoded. */
export function sponsoredSeccompProgram(
  arch: string,
): SeccompInstruction[] | null {
  const numbers = SECCOMP_ARCHITECTURES[arch]
  if (!numbers) return null
  return assemble([
    { op: 'ld', offset: SECCOMP_DATA_ARCH },
    { op: 'jeq', k: numbers.auditArch, else: 'kill' },
    { op: 'ld', offset: SECCOMP_DATA_NR },
    ...(numbers.hasX32
      ? [{ op: 'jge', k: X32_SYSCALL_BIT, then: 'kill' } as const]
      : []),
    { op: 'jeq', k: numbers.socket, then: 'socket' },
    { op: 'jeq', k: numbers.socketpair, then: 'socketpair' },
    { op: 'jeq', k: numbers.ioUringSetup, then: 'deny', else: 'allow' },
    { label: 'socket' },
    // The family is an `int`: the kernel reads the low 32 bits and so does this.
    { op: 'ld', offset: seccompDataArgLow(0) },
    { op: 'jeq', k: AF_UNIX, then: 'deny', else: 'allow' },
    { label: 'socketpair' },
    { op: 'ld', offset: seccompDataArgLow(1) },
    { op: 'and', k: SOCK_TYPE_MASK },
    { op: 'jeq', k: SOCK_DGRAM, then: 'deny', else: 'allow' },
    { label: 'deny' },
    { op: 'ret', k: SECCOMP_RET_ERRNO | EPERM },
    { label: 'allow' },
    { op: 'ret', k: SECCOMP_RET_ALLOW },
    { label: 'kill' },
    { op: 'ret', k: SECCOMP_RET_KILL_PROCESS },
  ])
}

/**
 * `struct sock_filter[]` as the kernel reads it, in native byte order: both
 * encoded architectures are little-endian.
 */
export function encodeSeccompProgram(
  program: readonly SeccompInstruction[],
): Uint8Array {
  const bytes = new Uint8Array(program.length * 8)
  const view = new DataView(bytes.buffer)
  program.forEach(({ code, jt, jf, k }, index) => {
    view.setUint16(index * 8, code, true)
    view.setUint8(index * 8 + 2, jt)
    view.setUint8(index * 8 + 3, jf)
    view.setUint32(index * 8 + 4, k >>> 0, true)
  })
  return bytes
}

/** What bwrap's `--seccomp` reads for this processor, or null: refuse the run. */
export function sponsoredSeccompFilter(arch: string): Uint8Array | null {
  const program = sponsoredSeccompProgram(arch)
  return program ? encodeSeccompProgram(program) : null
}
