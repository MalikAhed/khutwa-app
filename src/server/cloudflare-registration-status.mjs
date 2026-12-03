import { REGISTRATION_STATUS_PATH, readRegistrationStatus } from "./registration-status.mjs";

export function withRegistrationStatus(worker) {
  return {
    ...worker,
    async fetch(request, env, ctx) {
      const url = new URL(request.url);
      if (url.pathname !== REGISTRATION_STATUS_PATH) return worker.fetch(request, env, ctx);
      const origin = request.headers.get("Origin");
      const { status, payload, headers } = readRegistrationStatus({
        method:request.method,
        crossSite:request.headers.get("Sec-Fetch-Site") === "cross-site" || Boolean(origin && origin !== url.origin),
      });
      return Response.json(payload, { status, headers:{ "Cache-Control":"no-store", ...headers } });
    },
  };
}
