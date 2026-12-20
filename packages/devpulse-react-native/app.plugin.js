"use strict";

/**
 * Expo Config Plugin for @ritualdev-lab/devpulse-react-native.
 * Configures Android/iOS build metadata + Metro/Hermes source map & ProGuard upload hook.
 *
 * Usage in app.json / app.config.js:
 *   plugins: [["@ritualdev-lab/devpulse-react-native/app.plugin", { projectId: "...", endpoint: "https://devpulse.ritualdev.in" }]]
 */
function withDevPulseExpo(config, props = {}) {
  const nextConfig = { ...config };
  const endpoint = String(props.endpoint || "https://devpulse.ritualdev.in").replace(/\/+$/, "");
  const projectId = String(props.projectId || "");
  const release = String(props.release || nextConfig.version || "1.0.0");

  nextConfig.extra = {
    ...(nextConfig.extra || {}),
    devpulse: {
      endpoint,
      projectId,
      release,
      autoUploadSourceMaps: props.autoUploadSourceMaps !== false,
      uploadAndroidMapping: props.uploadAndroidMapping !== false,
    },
  };

  if (nextConfig.ios) {
    nextConfig.ios = {
      ...nextConfig.ios,
      infoPlist: {
        ...(nextConfig.ios.infoPlist || {}),
        DevPulseEndpoint: endpoint,
        ...(projectId ? { DevPulseProjectId: projectId } : {}),
      },
    };
  }

  if (nextConfig.android) {
    nextConfig.android = {
      ...nextConfig.android,
      manifestApplicationMetaData: {
        ...(nextConfig.android.manifestApplicationMetaData || {}),
        "in.ritualdev.devpulse.endpoint": endpoint,
        ...(projectId ? { "in.ritualdev.devpulse.projectId": projectId } : {}),
      },
    };
  }

  return nextConfig;
}

function buildEasSourceMapUploadCommand(opts = {}) {
  const dir = opts.dir || "./dist";
  const release = opts.release || "$EAS_BUILD_GIT_COMMIT_HASH";
  const endpoint = String(opts.endpoint || "https://devpulse.ritualdev.in").replace(/\/+$/, "");
  return `npx @ritualdev-lab/devpulse-cli upload-sourcemaps --key "$DEVPULSE_API_KEY" --release "${release}" --dir "${dir}" --endpoint "${endpoint}"`;
}

module.exports = withDevPulseExpo;
module.exports.withDevPulseExpo = withDevPulseExpo;
module.exports.buildEasSourceMapUploadCommand = buildEasSourceMapUploadCommand;
