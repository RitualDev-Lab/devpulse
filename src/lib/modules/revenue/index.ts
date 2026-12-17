import type { DevPulseModuleDefinition } from "../types";

export const revenueModule: DevPulseModuleDefinition = {
  id: "revenue",
  label: "Revenue & Billing Attribution",
  description: "MRR, net volume, and checkout failure revenue-at-risk across Stripe, Dodo Payments, Lemon Squeezy & Paddle.",
  navGroup: "Platform",
  optional: true,
  requiredSources: ["stripeApiKey", "dodoPaymentsApiKey"],
  ingestEndpoints: [
    {
      method: "POST",
      path: "/api/v1/webhooks/payments/[provider]",
      protocol: "Payment Provider Webhook",
      description: "Ingests subscription and charge lifecycle events from connected payment providers.",
    },
  ],
  navPage: {
    href: "/dashboard/revenue",
    label: "Revenue & Plan",
    iconKey: "credit-card",
    order: 10,
  },
  activation: { anyOf: ["hasRevenue"] },
  widgets: [
    {
      id: "revenue_stats",
      title: "Revenue & Monetization",
      defaultW: 6,
      defaultH: 1,
      conditionKey: "has_revenue_or_key",
    },
  ],
};
