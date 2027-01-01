# DevPulse Supply-Chain & Bundle Gate Action

Composite GitHub Action combining lockfile diffing (`package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, `poetry.lock`, `uv.lock`, `requirements.txt`, `go.sum`), JavaScript/Python AST behavioral capability scanning, OSV CVE checks, and gzipped bundle-size diffing on every pull request.

- **Security Center Live Demo:** https://devpulse.ritualdev.in/dashboard/security?demo=1
- **Package Intelligence & Badges:** https://devpulse.ritualdev.in/pkg/npm/%40ritualdev-lab/devpulse-js
- **Docs:** https://devpulse.ritualdev.in/docs

## Quickstart Workflow (`.github/workflows/devpulse-gate.yml`)

```yaml
name: Supply-Chain & Bundle Gate
on:
  pull_request:

jobs:
  gate:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      pull-requests: write
      checks: write
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: RitualDev-Lab/devpulse/.github/actions/devpulse-action@main
        with:
          api-key: ${{ secrets.DEVPULSE_API_KEY }}
          project-id: ${{ vars.DEVPULSE_PROJECT_ID }}
          bundle-dir: ".next/static"
          max-bundle-delta-kb: "50"
          fail-on-critical: "true"
```

## Outputs

- `blocked`: `'true'` if critical CVEs, malicious AST capabilities, or bundle budget exceedance fail the gate
- `bundle-delta-kb`: signed gzipped bundle size delta in kB (e.g. `+14.2`)
- `added-count` / `upgraded-count`: dependency churn summary posted directly onto the PR comment
