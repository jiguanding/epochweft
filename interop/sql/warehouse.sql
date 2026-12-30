-- SPDX-License-Identifier: Apache-2.0
-- Return one JSON object per line. The only inputs are the three local views.
-- Preserve every active row, including duplicates, null hashes and stale branches.
-- No reference table is read here.
WITH selected AS (
    SELECT 'scope' AS kind, s.chain_id, s.vault, s.start_block, s.end_block,
           CAST(NULL AS BIGINT) AS block_number, CAST(NULL AS VARCHAR) AS block_hash,
           CAST(NULL AS VARCHAR) AS tx_hash, CAST(NULL AS BIGINT) AS log_index,
           CAST(NULL AS VARCHAR) AS event_kind, CAST(NULL AS VARCHAR) AS sender_address,
           CAST(NULL AS VARCHAR) AS owner_address, CAST(NULL AS VARCHAR) AS receiver_address,
           CAST(NULL AS VARCHAR) AS assets, CAST(NULL AS VARCHAR) AS shares
    FROM ew_scope s
    UNION ALL
    SELECT 'checkpoint', p.chain_id, p.vault, s.start_block, s.end_block,
           p.block_number, p.block_hash, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL
    FROM ew_scope s JOIN ew_checkpoints p
      ON p.chain_id = s.chain_id AND lower(p.vault) = lower(s.vault)
     AND (p.block_number IS NULL OR p.block_number BETWEEN s.start_block AND s.end_block)
    UNION ALL
    SELECT 'event', e.chain_id, e.vault, s.start_block, s.end_block,
           e.block_number, e.block_hash, e.tx_hash, e.log_index, e.event_kind,
           e.sender_address, e.owner_address, e.receiver_address, e.assets, e.shares
    FROM ew_scope s JOIN ew_events e
      ON e.chain_id = s.chain_id AND lower(e.vault) = lower(s.vault)
     AND (e.block_number IS NULL OR e.block_number BETWEEN s.start_block AND s.end_block)
)
SELECT CAST(to_json(r) AS VARCHAR) AS json_line
FROM selected r
ORDER BY r.kind, r.block_number, r.log_index, r.block_hash, r.tx_hash;
