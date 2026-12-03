// @ts-check
/** @typedef {{signal?:AbortSignal}} RequestOptions */
/** @typedef {{baseUrl:string, fetchImpl?:typeof fetch, onError?:(error:Error)=>void, timeoutMs?:number}} AuthClientOptions */
/** @typedef {{ok:boolean, status:number, aborted?:boolean, body:unknown, serverTime?:number}} HttpResult */

const DEFAULT_REQUEST_TIMEOUT_MS = 12_000;

/** @returns {HttpResult} */
function unavailable(error) {
  return { ok:false, status:0, body:{ status:"unavailable", error } };
}

/**
 * Small transport boundary for the account API. Keeping fetch, timeouts, and
 * cancellation here prevents the fixture service from knowing HTTP details.
 */
/** @param {AuthClientOptions} options */
export function createAuthClient({
  baseUrl,
  fetchImpl = globalThis.fetch,
  onError = () => {},
  timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
}) {
  if (!baseUrl || typeof fetchImpl !== "function") throw new TypeError("auth client dependencies are required");

  /** @param {string} path @param {RequestInit} [options] @returns {Promise<HttpResult>} */
  async function request(path, options = {}) {
    const requestController = new AbortController();
    const externalSignal = options.signal;
    const abortFromCaller = () => requestController.abort(externalSignal?.reason);
    if (externalSignal?.aborted) abortFromCaller();
    else externalSignal?.addEventListener("abort", abortFromCaller, { once:true });
    // Leave time for the development proxy's five-second upstream deadline.
    // Two bounded attempts still fit inside the app's startup deadline.
    const timeout = setTimeout(() => requestController.abort(), path === "/session" ? Math.min(timeoutMs, 8000) : timeoutMs);

    try {
      requestController.signal.throwIfAborted();
      const { signal:_externalSignal, ...fetchOptions } = options;
      const response = await fetchImpl(`${baseUrl}${path}`, {
        credentials:"same-origin",
        ...fetchOptions,
        signal:requestController.signal,
        headers:options.body ? { "Content-Type":"application/json", ...(options.headers || {}) } : options.headers,
      });
      const body = await response.json().catch(() => ({}));
      // Navigation can cancel after headers arrive, while the body is decoding.
      requestController.signal.throwIfAborted();
      return { ok:response.ok, status:response.status, body, serverTime:Date.parse(response.headers?.get("Date") || "") };
    } catch (cause) {
      if (externalSignal?.aborted) return { ok:false, status:0, aborted:true, body:{ status:"aborted" } };
      if (requestController.signal.aborted) {
        return unavailable("تأخر الرد. حاول مجددًا.");
      }
      onError(new Error("The account service could not be reached.", { cause }));
      return unavailable("تحقّق من الإنترنت وحاول مجددًا.");
    } finally {
      clearTimeout(timeout);
      externalSignal?.removeEventListener("abort", abortFromCaller);
    }
  }

  return Object.freeze({
    request,
    /** @param {RequestOptions} [options] */
    async restoreSession({ signal } = {}) {
      const options = { signal, cache:/** @type {RequestCache} */ ("no-store") };
      const result = await request("/session", options);
      // A resumed phone can briefly have no connection. Retry this read once;
      // never retry sign-in writes or treat a rejected session as authenticated.
      return !result.aborted && (result.status === 0 || result.status >= 500)
        ? request("/session", options) : result;
    },
    /** @param {{field:string, value:string}} values @param {RequestOptions} [options] */
    checkAvailability(values, { signal } = {}) {
      return request("/availability", { method:"POST", body:JSON.stringify(values), signal });
    },
    /** @param {import("./learner-session.js").Registration & {referralCode?:string}} values @param {RequestOptions} [options] */
    register(values, { signal } = {}) {
      return request("/register", { method:"POST", body:JSON.stringify(values), signal });
    },
    /** @param {{identifier:string, password:string}} values @param {RequestOptions} [options] */
    signIn(values, { signal } = {}) {
      return request("/sign-in", { method:"POST", body:JSON.stringify(values), signal });
    },
    signOut:() => request("/sign-out", { method:"POST", keepalive:true }),
  });
}
