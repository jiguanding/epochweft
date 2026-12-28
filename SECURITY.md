# Security

This is a local test utility. It does not connect to a node, sign transactions, read wallets or execute contract bytecode. Run it on files from a trusted workspace. The CLI uses Node.js built-ins, accepts regular JSON files up to 4 MiB each and rejects malformed recognized events.

The receipt and balances are supplied by the caller. Matching inputs can be fabricated or incomplete. Check the block, deployment, event layout and balance window independently before relying on a result. An aggregate verdict is insufficient for any workflow that requires event-level attribution.

## Reporting

Use [GitHub private vulnerability reporting](https://github.com/jiguanding/epochweft/security/advisories/new) for a sensitive parser or reporting problem. Include the revision, Node.js version, expected behavior and a small synthetic reproducer. Do not attach secrets or personal data. If the private channel is unavailable, open an issue requesting a confidential contact without revealing the technical details.

Report issues concerning a third-party vault through its own disclosure process. Do not upload sensitive upstream traces here.

## Maintenance

The main branch receives fixes. The test workflow has read-only repository permissions and pins actions by commit. No downloadable binaries are distributed.
