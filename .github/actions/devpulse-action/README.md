# DevPulse Supply-Chain & Bundle Gate Action (`RitualDev-Lab/devpulse-action`)

Composite GitHub Action combining lockfile diffing, AST behavioral capability scanning, OSV CVE checks, and gzipped bundle-size diffing on pull requests.

## Usage

```yaml
- uses: RitualDev-Lab/devpulse-action@v1
  with:
    api-key: ${{ secrets.DEVPULSE_API_KEY }}
    project-id: ${{ vars.DEVPULSE_PROJECT_ID }}
    bundle-dir: ".next/static"
    max-bundle-delta-kb: "50"
```
