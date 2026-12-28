// SPDX-License-Identifier: Apache-2.0
import { checkMatrix } from './check-matrix.mjs'
import { load } from '../../src/read-json.mjs'
const matrix = await load(new URL('schedules.json', import.meta.url))
console.log(JSON.stringify(checkMatrix(matrix), null, 2))
