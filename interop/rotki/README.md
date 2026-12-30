# Can an empty wallet balance hide two missing transfers?

[Recorded results](observations.csv) · [Source observations](../centrifuge/mainnet/cases.json) · [rotki historical balances](https://github.com/rotki/rotki/blob/9a70600da86030d555ac003d96c7adc9e283ade5/rotkehlchen/balances/historical.py#L216-L285)

A local integration experiment reads two selected Ethereum transactions into rotki's test database. We supply the event interpretation. rotki stores the events, runs its historical balance processor and returns account-level amounts. The probe separately reads the stored movement indices and compares the two outputs with the observed on-chain transfers and closing balances.

| Input to the local database | Expected observation |
| --- | --- |
| Two share credits, two informational claims | JAAA and JTRSY each increase once. The 1,000 raw USDC opening balance is unchanged. |
| SISF received and sent onward | Logs 20 and 27 are present. No positive closing position remains. |
| Treat both claims as additional income | JAAA and JTRSY both double. Logs 349 and 353 are extra credits. |
| Drop the outgoing SISF movement | Log 27 is missing. SISF closes 101,769,883,478,721,272,573,788 base units too high. |
| Drop both SISF movements | The selected account has no metric history. Treating absence as zero would conceal both missing movements. |
| Credit a second synthetic wallet one raw unit of each share | Its balances appear under that wallet only. |

The controls deliberately supply incorrect inputs. The probe uses upstream fixtures and [real processing code](https://github.com/rotki/rotki/blob/9a70600da86030d555ac003d96c7adc9e283ade5/rotkehlchen/tasks/historical_balances.py#L1032). It does not exercise the production receipt decoder, a running user's database, pricing, the desktop UI or its CSV export. The CSV here is produced by EpochWeft. No upstream bug, adoption or independent replication is claimed.

## Run with a disposable checkout

The source pin uses free-threaded CPython 3.14. Set up [uv](https://docs.astral.sh/uv/) and Git. Run from the EpochWeft repository root. The preparation step downloads upstream software. The tests disable sockets. A clean checkout is separate from your own rotki data.

```sh
scratch=$(mktemp -d)
rotki="$scratch/rotki"
git init -q "$rotki"
git -C "$rotki" remote add origin https://github.com/rotki/rotki.git
git -C "$rotki" sparse-checkout init --cone
git -C "$rotki" sparse-checkout set rotkehlchen
git -C "$rotki" fetch --depth=1 --filter=blob:none origin 9a70600da86030d555ac003d96c7adc9e283ade5
git -C "$rotki" checkout --detach FETCH_HEAD
(cd "$rotki" && uv sync --python 3.14t --frozen --no-install-project --no-default-groups --group dev)
python3 interop/rotki/run.py "$rotki" --csv > "$scratch/actual.csv"
diff -u interop/rotki/observations.csv "$scratch/actual.csv"
```

Omit `--csv` for the JSON result, including the movement indices. The runner uses a source checkout without installing the rotki distribution. The upstream diagnostic may show a fallback package version. The runner checks the Git revision and tracked backend files before pytest.

## Reading the experiment

- The nonzero opening amount is a synthetic entry at the previous second. The on-chain comparator uses parent and closing blocks. A one-second difference in this controlled dataset is not a general time-to-block conversion. No production account ownership is inferred.
- For these transactions we use the receipt's block-wide log index as the fixture sequence index. ERC-20 movements are receives and spends. The normal mapping records the associated claim as informational. Each pair of indices is checked against the database, including movement direction, token and amount. An application using another sequence convention needs its own mapping.
- The grouped historical query returns only positive amounts. The CSV keeps empty values distinct from numeric zero. `no-history` means the query returned no metric history for the selected account. `no-positive-row` means the history exists without a positive row for that asset. The hypothetical zero conversion is isolated in `delta_if_absent_as_zero`. Only an independent balance observation can confirm a zero closing balance.
- Each scenario uses a fresh database. All query cutoffs are in seconds and stored events use integer milliseconds. Token units are converted using exact decimal arithmetic at six or eighteen decimal places.
