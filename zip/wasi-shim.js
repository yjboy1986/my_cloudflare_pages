"use strict";
// Minimal WASI preview1 shim for the browser: just enough to run a
// wasi-libc command-line program that uses argv and stdout (the
// holmes --target wasm build of zipgen.221b). No filesystem, no
// network; stdin is always EOF. Exposes runWasiProgram(bytes, args)
// -> Promise<string> resolving to the program's stdout.
async function runWasiProgram(bytes, args) {
  const text = { out: "", err: "" };
  let memory = null;
  const view = () => new DataView(memory.buffer);
  const u8 = () => new Uint8Array(memory.buffer);
  const writeU32 = (ptr, v) => view().setUint32(ptr, v, true);
  const writeU64 = (ptr, v) => view().setBigUint64(ptr, BigInt(v), true);
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const argBytes = args.map(a => enc.encode(a + "\0"));
  const imports = {
    args_sizes_get(argcPtr, bufSizePtr) {
      writeU32(argcPtr, args.length);
      let size = 0;
      for (const b of argBytes) size += b.length;
      writeU32(bufSizePtr, size);
      return 0;
    },
    args_get(argvPtr, bufPtr) {
      let p = bufPtr;
      const mem = u8();
      argBytes.forEach((b, i) => {
        writeU32(argvPtr + i * 4, p);
        mem.set(b, p);
        p += b.length;
      });
      return 0;
    },
    environ_sizes_get(countPtr, sizePtr) {
      writeU32(countPtr, 0);
      writeU32(sizePtr, 0);
      return 0;
    },
    environ_get() { return 0; },
    clock_time_get(id, precision, resultPtr) {
      writeU64(resultPtr, BigInt(Date.now()) * 1000000n);
      return 0;
    },
    random_get(buf, len) {
      const mem = u8();
      for (let i = 0; i < len; i++) mem[buf + i] = (Math.random() * 256) | 0;
      return 0;
    },
    sched_yield() { return 0; },
    fd_fdstat_get(fd, buf) {
      const v = view();
      v.setUint8(buf, 2);
      v.setUint16(buf + 2, 0, true);
      v.setBigUint64(buf + 8, 0xffffffffffffffffn, true);
      v.setBigUint64(buf + 16, 0xffffffffffffffffn, true);
      return 0;
    },
    fd_read(fd, iovsPtr, iovsLen, nreadPtr) {
      writeU32(nreadPtr, 0);
      return 0;
    },
    fd_seek(fd, offset, whence, newPtr) {
      writeU64(newPtr, 0);
      return 0;
    },
    fd_write(fd, iovsPtr, iovsLen, nwrittenPtr) {
      const v = view();
      const mem = u8();
      let total = 0;
      let s = "";
      for (let i = 0; i < iovsLen; i++) {
        const ptr = v.getUint32(iovsPtr + i * 8, true);
        const len = v.getUint32(iovsPtr + i * 8 + 4, true);
        total += len;
        if (fd === 1 || fd === 2) s += dec.decode(mem.subarray(ptr, ptr + len));
      }
      if (fd === 1) text.out += s;
      else if (fd === 2) text.err += s;
      writeU32(nwrittenPtr, total);
      return 0;
    },
    proc_exit(code) {
      const e = new Error("proc_exit");
      e.code = code;
      e.isProcExit = true;
      throw e;
    },
  };
  const { instance } = await WebAssembly.instantiate(bytes, {
    wasi_snapshot_preview1: imports,
  });
  memory = instance.exports.memory;
  try {
    instance.exports._start();
  } catch (e) {
    if (!e.isProcExit) throw e;
    if (e.code !== 0) throw new Error("wasm exited " + e.code + ": " + text.err);
  }
  return text.out;
}
if (typeof module !== "undefined") module.exports = { runWasiProgram };
