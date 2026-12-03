export const REGISTRATION_STATUS_PATH = "/api/auth/registration-status";

export function readRegistrationStatus({ method, crossSite }) {
  if (method !== "GET") return { status:405, payload:{ status:"method-not-allowed" }, headers:{ Allow:"GET" } };
  if (crossSite) return { status:403, payload:{ status:"forbidden" } };
  // Older clients still check this route before opening the signup form.
  return { status:200, payload:{ status:"available" } };
}
