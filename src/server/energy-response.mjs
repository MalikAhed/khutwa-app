export const ENERGY_RESPONSE_HEADER = 'x-khutwa-energy';

// Open tabs using the previous app keep the original wire format.
export function translateEnergyResponse(payload, usesEnergy) {
  if (payload.resources) {
    const { energy, nextEnergyAt, hearts, nextHeartAt, ...rest } = payload.resources;
    const balance = energy ?? hearts;
    const reset = nextEnergyAt !== undefined ? nextEnergyAt : nextHeartAt;
    payload.resources = usesEnergy
      ? { ...rest, energy:balance, nextEnergyAt:reset }
      : { ...rest, hearts:balance, nextHeartAt:reset };
  }
  if (['browser-heart-limit','browser-energy-limit'].includes(payload.status))
    payload.status = usesEnergy ? 'browser-energy-limit' : 'browser-heart-limit';
  return payload;
}

export function withEnergyResponse(handler) {
  return (request, response, pathname) => {
    const usesEnergy = request.headers[ENERGY_RESPONSE_HEADER] === '1';
    const output = Object.create(response);
    output.writeHead = (status, headers) => ({end(contents) {
      if (contents) contents = JSON.stringify(translateEnergyResponse(JSON.parse(String(contents)),usesEnergy));
      return response.writeHead(status,headers).end(contents);
    }});
    return handler(request,output,pathname);
  };
}
