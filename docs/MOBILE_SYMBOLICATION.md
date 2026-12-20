# Mobile Symbolication & Native Crash Runbook

## 1. React Native & Expo (Hermes Bytecode)
1. Install `@ritualdev-lab/devpulse-react-native` and add the Expo config plugin in `app.json` / `app.config.js`:
   ```json
   {
     "expo": {
       "plugins": [
         ["@ritualdev-lab/devpulse-react-native/app.plugin", {
           "projectId": "YOUR_PROJECT_ID",
           "endpoint": "https://devpulse.ritualdev.in"
         }]
       ]
     }
   }
   ```
2. Hermes stacks report `address at index.android.bundle:1:<virtualOffset>`. Upload both the Metro `.map` and Hermes bundle maps via `devpulse upload-sourcemaps --dir ./dist --release $GIT_SHA`.
3. Offline crash envelopes queue in `react-native-mmkv` or `@react-native-async-storage/async-storage` and flush automatically on next launch via `flushDevPulseQueue()`.

## 2. Android ProGuard / R8 (`mapping.txt`)
- In `android/app/build.gradle`, keep `minifyEnabled true` and `shrinkResources true`.
- Upload `android/app/build/outputs/mapping/release/mapping.txt` with the exact `versionName`/`GIT_SHA`:
  ```bash
  npx @ritualdev-lab/devpulse-cli upload-sourcemaps \
    --key "$DEVPULSE_API_KEY" \
    --release "$RELEASE_VERSION" \
    --dir android/app/build/outputs/mapping/release
  ```
- DevPulse automatically retraces obfuscated Java/Kotlin frames (`a.b.c.a(SourceFile:15)`) back to the original class, method, and mapped source line.

## 3. Android NDK `.so` / Breakpad `.sym` & iOS `.dSYM`
- Point `--dir` at unstripped ELF32 (`armeabi-v7a`) or ELF64 (`arm64-v8a`) `.so` libraries, Breakpad `.sym` files, or Apple `.dSYM` bundles.
- `devpulse-cli` compiles them client-side into compact `devpulse-symcache-v1` JSON indexes so Cloudflare Workers symbolicates native addresses in O(log N) without hitting 128 MB isolate limits.
