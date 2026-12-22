# Security

Report a weakness privately: on GitHub, **Security**, then **Report a vulnerability**. Please do not open an
issue for it.

## What to expect of Cortex

- The hub and the papers service listen on `127.0.0.1` alone, with no password. Any program that runs as you
  can call them, and so can approve a file in your name. Do not run agents you do not trust, and do not
  forward these ports.
- A web page of another origin cannot call the hub: it refuses such requests.
- Keys belong in `.settings/`, which git ignores and which only you can read.
- An installer checks the bundle it downloads against the release's `SHA256SUMS`. To check where a bundle was
  built: `gh attestation verify <bundle> --repo Aokiji996/cortex`.
