import { defineRailway, github, project, service, volume } from "railway/iac";
// This repository manages only its own resources in the environment. Other
// repositories export their own partial name.
// See https://docs.railway.com/infrastructure-as-code#multi-repo-projects
export const partial = "nmi-checkout";
export default defineRailway(() => {
  // The service's data volume, mounted at /data. Declared here so the plan
  // keeps it attached; leaving it out of this file would detach it.
  const nmiCheckoutVolume = volume("nmi-checkout-volume", { alerts: { usage: { "100": {}, "80": {}, "95": {} } }, allowOnlineResize: true, region: "us-west2", sizeMB: 50000 });
  const nmiCheckout = service("nmi-checkout", {
    source: github("mattbirchler/nmi-checkout", { branch: "main", checkSuites: false }),
    build: { buildEnvironment: "V3", builder: "RAILPACK" },
    start: "bun src/server/index.ts",
    healthcheck: "/api/health",
    healthcheckTimeout: 60,
    // Carried over from railway.json. The policy itself is ON_FAILURE,
    // Railway's default, which it stores as unset.
    deploy: { restartPolicyMaxRetries: 5 },
    replicas: { "us-west2": 1 },
    volumeMounts: { "/data": nmiCheckoutVolume },
  });

  return project("nmi-checkout", {
    variables: { managed: false },
    resources: [nmiCheckout, nmiCheckoutVolume],
  });
});
