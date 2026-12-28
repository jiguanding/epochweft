# Security

The core checker runs offline and reads files. It does not connect to a node, sign transactions, read wallets or execute contract bytecode. Run it on files from a trusted workspace. The CLI uses Node.js built-ins, accepts regular JSON files up to 4 MiB each and rejects malformed recognized events.

The receipt and balances are supplied by the caller. Matching inputs can be fabricated or incomplete. Check the block, deployment, event layout and balance window independently before relying on a result. An aggregate verdict is insufficient for any workflow that requires event-level attribution.

A table match concerns the population selected by the caller. If both the export and the reference omit a transaction, the checker cannot recover it. Preserve the original per-row block hash, retain orphan rows in the exported scope and compare the database snapshot separately from any delivery replay.

The optional Ponder example installs third-party packages in its own directory. It binds its HTTP services to loopback and uses an in-memory test database. The live variant runs local test bytecode and sends mock transactions to an Anvil child process. Use only the pinned test fixture and a trusted toolchain. Keep state dumps and application credentials out of the repository.

Optional source reproductions download upstream code. Inspect pinned sources and use an isolated environment without signing keys. The Centrifuge harness uses a temporary build tree, disables Forge FFI and reads only the auxiliary IR artifact directory through file cheatcodes. The Naryo probe downloads source and build dependencies with pinned digests and invokes the local JDK.

## Reporting

Use [GitHub private vulnerability reporting](https://github.com/jiguanding/epochweft/security/advisories/new) for a sensitive parser or reporting problem. Include the revision, Node.js version, expected behavior and a small synthetic reproducer. Do not attach secrets or personal data. If the private channel is unavailable, open an issue requesting a confidential contact without revealing the technical details.

Report issues concerning a third-party vault through its own disclosure process. Do not upload sensitive upstream traces here.

## Maintenance

The main branch receives fixes. The test workflow has read-only repository permissions and pins actions by commit. No downloadable binaries are distributed.
