# @ritualdev-lab/devpulse-react-native

Official React Native & Expo SDK for DevPulse ([Crash Stream Demo](https://devpulse.ritualdev.in/dashboard/crashes?demo=1) · [Docs](https://devpulse.ritualdev.in/docs)) with:

- Automatic `ErrorUtils.setGlobalHandler` and unhandled promise rejection hooks
- Hermes bytecode frame parsing (`address` + `virtualOffset`) and EAS/Metro auto source-map upload plugin (`app.plugin.js`)
- Bounded offline crash queue supporting `react-native-mmkv` and `@react-native-async-storage/async-storage`
- Automatic JS engine (`hermes`/`jsc`), OS, device model, Expo SDK, network, and battery context
- Paired Android ProGuard/R8 `mapping.txt` + NDK `.so` symbolication via `@ritualdev-lab/devpulse-cli`

## Install

```bash
npx expo install @ritualdev-lab/devpulse-react-native
# or: npm install @ritualdev-lab/devpulse-react-native
```

## Runtime Initialization

```ts
import { initDevPulseReactNative } from "@ritualdev-lab/devpulse-react-native";

initDevPulseReactNative({
  apiKey: process.env.EXPO_PUBLIC_DEVPULSE_KEY!,
  endpoint: "https://devpulse.ritualdev.in",
  release: "mobile@1.4.0",
});
```

## Expo Config Plugin (`app.json` / `app.config.ts`)

```json
{
  "expo": {
    "plugins": [
      [
        "@ritualdev-lab/devpulse-react-native/app.plugin",
        {
          "projectId": "YOUR_PROJECT_ID",
          "endpoint": "https://devpulse.ritualdev.in"
        }
      ]
    ]
  }
}
```

## Upload Android ProGuard/R8 & NDK Symbols

```bash
npx -y @ritualdev-lab/devpulse-cli upload-sourcemaps \
  --key "$DEVPULSE_API_KEY" \
  --release mobile@1.4.0 \
  --dir android/app/build/outputs
```
