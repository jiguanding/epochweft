// SPDX-License-Identifier: Apache-2.0
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { InputError } from './input.mjs'

const limit = 4 * 1024 * 1024

// JSON.parse accepts duplicate keys and silently keeps the last value. Scan
// already-valid JSON for object member labels, decoding escaped key spellings.
function rejectDuplicateKeys(text) {
  const objects = []
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '{') {
      if (objects.length >= 128) throw new InputError('too many nested JSON objects')
      objects.push(new Set())
    } else if (text[i] === '}') objects.pop()
    else if (text[i] === '"') {
      const start = i
      while (text[++i] !== '"') {
        if (text[i] === '\\') i++
      }
      let next = i + 1
      while (next < text.length && /\s/.test(text[next])) next++
      if (text[next] !== ':') continue
      const key = JSON.parse(text.slice(start, i + 1))
      const keys = objects.at(-1)
      if (keys.has(key)) throw new InputError('duplicate JSON object key')
      keys.add(key)
    }
  }
}

async function read(file, lines) {
  const handle = await open(file, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0))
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
    let text, value
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, count))
      if (lines) {
        const records = text.replace(/\r?\n$/, '').split(/\r?\n/, 20482)
        if (records.length > 20481) throw Error('too many lines')
        value = records.map((line) => JSON.parse(line))
      } else value = JSON.parse(text)
    } catch {
      throw new InputError('expected UTF-8 JSON')
    }
    rejectDuplicateKeys(text)
    const sha256 = createHash('sha256').update(buffer.subarray(0, count)).digest('hex')
    return { value, sha256 }
  } finally {
    await handle.close()
  }
}

export const readDocument = (file) => read(file, false)
export const readJsonLines = (file) => read(file, true)

export async function load(file) {
  return (await readDocument(file)).value
}
