# Contributing

A small case with a clear observation is useful even without a new adapter. Open an issue describing the event that an indexer sees, the debit that a test can measure and the mistake that would otherwise pass.

## Send a change

1. Fork the repository and create a topic branch. Use Node.js 22.13 or later.
2. Keep new inputs small, synthetic or drawn from a local test you are permitted to publish. Cite the implementation revision and show how to reproduce the observation. Leave third-party contract sources in their own repositories.
3. For a new profile, include one matching export, one incorrect export with the same aggregate totals and a case where the available events cannot identify individual claims. Explain which events overlap and how a reviewer can tell.
4. Run `node --test test/*.test.mjs`. If a fixture changed, compare the raw event window again and document any new offsets.
5. Sign off each commit with `git commit -s` and open a pull request. Describe observable changes, remaining limitations and test results.

By signing off you certify the [Developer Certificate of Origin 1.1](https://developercertificate.org/). Only sign contributions for which you can make that certification. Code and documentation in this repository use [Apache-2.0](LICENSE). Do not submit secrets, customer records or private transaction data.

Report sensitive issues as described in [SECURITY.md](SECURITY.md). Discuss technical disagreements with a reproducible example. Keep feedback about the change and treat other contributors with respect.
