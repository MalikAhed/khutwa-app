import { ENERGY_RESPONSE_HEADER, translateEnergyResponse } from './energy-response.mjs';

// The recovered account Worker still uses the deployed resource field names
// internally. Translate its public progress response for opted-in clients.
export function withCloudflareEnergyResponse(worker) {
  return {
    ...worker,
    async fetch(request, env, ctx) {
      const response = await worker.fetch(request, env, ctx);
      if (new URL(request.url).pathname !== '/api/progress'
        || request.headers.get(ENERGY_RESPONSE_HEADER) !== '1'
        || !response.headers.get('content-type')?.startsWith('application/json')) return response;
      const payload = await response.clone().json().catch(() => null);
      if (!payload || (!payload.resources && payload.status !== 'browser-heart-limit')) return response;
      const headers = new Headers(response.headers);
      for (const name of ['content-length','content-encoding','content-md5','content-digest','repr-digest','digest','etag'])
        headers.delete(name);
      return Response.json(translateEnergyResponse(payload,true),{
        status:response.status, statusText:response.statusText, headers,
      });
    },
  };
}
