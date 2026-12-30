# SPDX-License-Identifier: Apache-2.0
"""Exercise a separate rotki checkout through its own test database fixtures."""
import json
from pathlib import Path

import pytest
from eth_utils import to_checksum_address

from rotkehlchen.assets.utils import get_or_create_evm_token
from rotkehlchen.balances.historical import HistoricalBalancesManager
from rotkehlchen.db.filtering import HistoricalBalancesFilterQuery
from rotkehlchen.db.history_events import DBHistoryEvents
from rotkehlchen.fval import FVal
from rotkehlchen.history.events.structures.evm_event import EvmEvent
from rotkehlchen.history.events.structures.types import HistoryEventSubType, HistoryEventType
from rotkehlchen.locations.constants import LOCATION_ETHEREUM
from rotkehlchen.tasks.historical_balances import process_historical_balances
from rotkehlchen.types import ChainID, Timestamp, TimestampMS, deserialize_evm_tx_hash

CASES = json.loads((Path(__file__).resolve().parents[1] / 'centrifuge/mainnet/cases.json').read_text())
SYMBOLS = {'281474976710663': 'JAAA', '281474976710662': 'JTRSY', '281474976710677': 'SISF'}


def units(raw, decimals):
    # Format without a binary float or a context-dependent division.
    whole, tail = divmod(int(raw), 10 ** decimals)
    return FVal(f'{whole}.{tail:0{decimals}d}')


@pytest.mark.parametrize(('case', 'mode'), [
    (0, 'movements'),
    (1, 'movements'),
    (0, 'also-credit-claim'),
    (1, 'omit-debit'),
    (1, 'omit-both'),
    (0, 'foreign-account'),
])
def test_historical_position(database, messages_aggregator, case, mode):
    row = CASES[case]
    wallet = to_checksum_address(row['account'])
    other = to_checksum_address('0x' + 'ab' * 20)
    ts = row['time']
    events, tokens = [], {}
    positions = [(row['cash'], 'USDC', None)]
    positions.extend((c['position'], SYMBOLS[c['poolId']], c) for c in row['claims'])

    def add(asset, kind, at, sequence, value, label=wallet, tx=row['transactionHash']):
        events.append(EvmEvent(
            tx_ref=deserialize_evm_tx_hash(tx),
            sequence_index=sequence,
            timestamp=TimestampMS(at * 1000),
            location=LOCATION_ETHEREUM,
            event_type=kind,
            event_subtype=HistoryEventSubType.NONE,
            asset=asset,
            amount=value,
            location_label=label,
        ))

    for p, symbol, claim in positions:
        token = tokens[symbol] = get_or_create_evm_token(
            userdb=database, chain_id=ChainID.ETHEREUM,
            evm_address=to_checksum_address(p['token']),
            decimals=p['decimals'], symbol=symbol, name=symbol,
        )
        assert token.decimals == p['decimals']
        if int(p['open']):
            # A synthetic opening entry, deliberately outside the selected transaction.
            add(token, HistoryEventType.RECEIVE, ts - 1, 0, units(p['open'], p['decimals']),
                tx='0x' + 'ee' * 32)
        if claim is None:
            continue
        for movement in p['transfers']:
            if mode == 'omit-both' or (mode == 'omit-debit' and movement['debit']):
                continue
            assert movement['debit'] != movement['credit']
            kind = HistoryEventType.RECEIVE if movement['credit'] else HistoryEventType.SPEND
            add(token, kind, ts, movement['index'], units(movement['amount'], p['decimals']))
        # This interpretation is supplied by the probe, not by a production decoder.
        kind = HistoryEventType.RECEIVE if mode == 'also-credit-claim' else HistoryEventType.INFORMATIONAL
        add(token, kind, ts, claim['logIndex'], units(claim['shares'], p['decimals']))
        if mode == 'foreign-account':
            add(token, HistoryEventType.RECEIVE, ts, claim['logIndex'], units(1, p['decimals']),
                label=other, tx='0x' + 'cc' * 32)

    with database.user_write() as cursor:
        DBHistoryEvents(database).add_history_events(write_cursor=cursor, history=events)
    assert process_historical_balances(database, messages_aggregator)
    # Compare the stored event sequence with the observed share movements. The fixture
    # explicitly maps block-wide log indices to sequence indices for this experiment.
    with database.conn.read_ctx() as cursor:
        stored = cursor.execute(
            'SELECT sequence_index, asset, type, amount FROM history_events '
            'WHERE timestamp = ? AND location_label = ? ORDER BY sequence_index',
            (ts * 1000, wallet),
        ).fetchall()
    observed = {
        n: (asset, kind, FVal(amount)) for n, asset, kind, amount in stored
        if kind in (HistoryEventType.RECEIVE.serialize(), HistoryEventType.SPEND.serialize())
    }
    assert len(stored) == len({x[0] for x in stored})
    expected_moves = {
        move['index']: (tokens[symbol].identifier,
                        (HistoryEventType.RECEIVE if move['credit'] else HistoryEventType.SPEND).serialize(),
                        units(move['amount'], p['decimals']))
        for p, symbol, claim in positions if claim for move in p['transfers']
    }
    missing = sorted(set(expected_moves) - set(observed))
    extra = sorted(set(observed) - set(expected_moves))
    assert missing == {'omit-debit': [27], 'omit-both': [20, 27]}.get(mode, [])
    assert extra == ([349, 353] if mode == 'also-credit-claim' else [])
    assert all(observed[k] == expected_moves[k] for k in observed.keys() & expected_moves.keys())
    manager = HistoricalBalancesManager(database)

    def get(at, label):
        pending, entries = manager.get_balances(
            HistoricalBalancesFilterQuery.make(
                timestamp=Timestamp(at), location=LOCATION_ETHEREUM, location_label=label,
            ),
            group_by_account=True,
        )
        assert pending is False
        out = {}
        for entry in entries or []:
            assert entry.location_label == label
            assert not entry.protocol
            assert entry.asset.identifier not in out
            out[entry.asset.identifier] = entry.amount
        return out, entries is None

    (before, no_open_history), (after, no_close_history) = get(ts - 1, wallet), get(ts, wallet)
    assert no_open_history == (case == 1)
    # A liquidated position has an empty result. If both movements were omitted
    # there is no metric history at all. Preserve this difference in the report.
    assert no_close_history == (mode == 'omit-both')
    results = []
    for p, symbol, claim in positions:
        key = tokens[symbol].identifier
        scale = 10 ** p['decimals']
        observed_open = (before.get(key, FVal(0)) * scale).to_int(exact=True)
        assert observed_open == int(p['open'])
        expected = int(p['close'])
        if claim and mode in ('also-credit-claim', 'omit-debit'):
            expected += int(claim['shares'])
        observed_close = (after.get(key, FVal(0)) * scale).to_int(exact=True)
        assert observed_close == expected
        if claim and mode == 'foreign-account':
            assert get(ts, other)[0][key] == units(1, p['decimals'])
        status = 'present' if key in after else 'no-history' if no_close_history else 'no-positive-row'
        results.append({
            'token': symbol, 'openRaw': p['open'], 'closingRaw': p['close'],
            'returnedRaw': str(observed_close) if key in after else None,
            'differenceIfAbsentAsZero': str(observed_close - int(p['close'])),
            'bucket': status,
            'missingLogs': [n for n in missing if expected_moves[n][0] == key],
            'extraLogs': [n for n in extra if observed[n][0] == key],
        })
    print('EPOCHWEFT ' + json.dumps({
        'height': row['blockNumber'], 'mode': mode, 'movementIndices': sorted(observed),
        'missing': missing, 'extra': extra, 'rows': results,
    }))
