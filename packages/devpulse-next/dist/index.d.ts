export interface DevPulseNextConfig {
  apiKey?: string;
  endpoint?: string;
  release?: string;
  environment?: string;
}
export interface NextRequestContext {
  path?: string;
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
}
export interface NextErrorContext {
  routerKind?: string;
  routePath?: string;
  routeType?: string;
}
export declare function withDevPulseConfig<T extends Record<string, unknown>>(
  nextConfig: T,
  options?: DevPulseNextConfig
): T;
export declare function createOnRequestErrorHandler(
  config?: DevPulseNextConfig
): (error: unknown, request?: NextRequestContext, context?: NextErrorContext) => Promise<boolean>;
export declare function getDevPulseScriptProps(options: {
  projectKey: string;
  endpoint?: string;
  captureCrashes?: boolean;
  release?: string;
}): {
  src: string;
  "data-project": string;
  "data-vitals": "true";
  "data-crashes"?: "true";
  "data-version"?: string;
};
