import type { DevPulseModuleDefinition } from "../types";

export const adminModule: DevPulseModuleDefinition = {
  id: "admin",
  label: "Organization & RBAC Admin",
  description: "SAML 2.0 SSO, SCIM provisioning, scoped API keys, audit log streaming, and tenant DB isolation.",
  navGroup: "Platform",
  optional: true,
  requiredSources: [],
  ingestEndpoints: [
    {
      method: "GET",
      path: "/api/scim/v2/Users",
      protocol: "SCIM 2.0 Provisioning",
      description: "Enterprise identity directory synchronization endpoint.",
    },
  ],
  navPage: {
    href: "/dashboard/admin",
    label: "Org & RBAC Admin",
    iconKey: "building",
    order: 20,
  },
  activation: { hiddenByDefault: true },
  widgets: [],
};
