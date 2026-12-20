# @ritualdev-lab/devpulse-react-native

Official React Native & Expo SDK for DevPulse with:

- Automatic `ErrorUtils.setGlobalHandler` and unhandled promise rejection hooks
- Hermes bytecode frame parsing (`address` + `virtualOffset`) and EAS/Metro auto source-map upload plugin (`app.plugin.js`)
- Bounded offline crash queue supporting `react-native-mmkv` and `@react-native-async-storage/async-storage`
- Automatic JS engine (`hermes`/`jsc`), OS, device model, Expo SDK, network, and battery context

## Expo Quick Setup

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
