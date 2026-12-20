# Bundlers, Source Maps & PR Bundle-Size Diffing

## 1. Custom Vite / Rollup Configuration
```ts
// vite.config.ts
export default {
  build: {
    sourcemap: "hidden", // generates .map files without exposing //# sourceMappingURL in prod bundles
  },
};
```
Upload `./dist` after `vite build`, then delete `dist/**/*.map` before uploading static assets to your public CDN so source code stays private inside DevPulse R2.

## 2. Custom Webpack 5 Configuration
- Set `devtool: "hidden-source-map"` in production Webpack builds.
- If using micro-frontends or custom `output.publicPath` prefixes (`https://cdn.example.com/assets/`), DevPulse matches source maps by basename + `debugId` automatically.

## 3. Next.js (`@ritualdev-lab/devpulse-next`)
Wrap `next.config.ts` with `withDevPulseConfig` or run:
```bash
npx @ritualdev-lab/devpulse-cli upload-sourcemaps --key "$DEVPULSE_API_KEY" --release "$VERCEL_GIT_COMMIT_SHA" --dir .next/static
```

## 4. `devpulse-action` PR Bundle-Size + Supply-Chain Gate
Use `.github/actions/devpulse-action` (or `RitualDev-Lab/devpulse-action@v1`) with `bundle-dir: ".next/static"` and `max-bundle-delta-kb: "50"` to comment gzipped bundle deltas alongside AST dependency capability flags and OSV CVE checks.
