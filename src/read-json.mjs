// SPDX-License-Identifier: Apache-2.0
import { open } from 'node:fs/promises'
import { InputError } from './input.mjs'

const limit = 4 * 1024 * 1024

export async function load(file) {
  const handle = await open(file, 'r')
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || stat.size > limit) throw new InputError('expected a regular file up to 4 MiB')
    const buffer = Buffer.alloc(stat.size + 1)
    let count = 0
    while (count < buffer.length) {
      const { bytesRead } = await handle.read(buffer, count, buffer.length - count)
      if (bytesRead === 0) break
      count += bytesRead
    }
    if (count !== stat.size) throw new InputError('file length changed during read')
    try {
      return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, count)))
    } catch {
      throw new InputError('expected UTF-8 JSON')
    }
  } finally {
    await handle.close()
  }
}
