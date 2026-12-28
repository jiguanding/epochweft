// SPDX-License-Identifier: Apache-2.0
import { Hono } from 'hono'
import { db } from 'ponder:api'
import { claim } from 'ponder:schema'

const app = new Hono()
// Read the whole table. Filtering by the new block hash would hide stale rows.
app.get('/claims', async (c) => {
  const rows = await db.select().from(claim).orderBy(claim.logIndex)
  return c.json(
    rows.map((r) => ({
      ...r,
      requestId: String(r.requestId),
      assets: String(r.assets),
      shares: String(r.shares)
    }))
  )
})
export default app
