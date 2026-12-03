// @ts-check
import { currentPeriodSubjects } from '../domain/subscription-periods.js';
import { hasFreeLessonPractice } from '../domain/free-practice.js';
import { createOfflineAccess } from "./offline-access.js";
import { getCourseSubjects } from "../data/course.js";
import { readSubscriptionSubjects, subscriptionCovers } from '../domain/subscription-access.js';
import { getSubjectRoadmap } from "../data/subject-roadmaps.js";
import { duplicateAccountFieldMessage, identifierAliases, isAccountIdentifierField, isValidVisitorSelection, validateAccountField } from "../domain/account.js";
import { createAuthClient } from "./auth-client.js";
import { createLearnerStorage, defaultErrorReporter, GUEST_TRIAL_STORAGE_KEY, TEMPORARY_ACCOUNT_STORAGE_KEY, VISITOR_SELECTION_STORAGE_KEY } from "./learner-storage.js";

/** @typedef {'free'|'subscribed'|'banned'} AccountType */
/** @typedef {{curriculum:string, path:string}} VisitorSelection */
/** @typedef {VisitorSelection & {id:string, username:string, phone?:string, accountType:AccountType, displayName?:string, isOwner?:boolean, offlineReconnectExempt?:boolean, subscriptionPeriods?:Record<string,string|null>, subscriptionSubjects?:string[]|null}} ApiAccount */
/** @typedef {{progressOwner:string, type:AccountType, displayName:string, homeScenarioId:string, isOwner?:boolean, offlineReconnectExempt?:boolean, subscriptionPeriods?:Record<string,string|null>, subscriptionSubjects?:string[]|null}} LearnerAccount */
/** @typedef {VisitorSelection & {username:string, password:string, phone:string}} Registration */
/** @typedef {{status:'invalid'|'unavailable'|'aborted'|'forbidden'|'rate-limited'|'duplicate'|'device-limit'|'browser-account-limit', error?:string, field?:string, fieldErrors?:Record<string,string>}} AccountFailure */
/** @typedef {{status:'created'|'signed-in', accountType:AccountType}|AccountFailure} AccountResult */
/** @typedef {{status:'available', field:string}|AccountFailure} AvailabilityResult */
/** @typedef {VisitorSelection & {accountType:'free'|'subscribed',displayName?:string,subscriptionPeriods?:Record<string,string|null>, subscriptionSubjects?:string[]|null}} StudentPreview */
/** @typedef {{storage?:Storage|null, progressStore?:ReturnType<typeof import('./subject-progress-store.js').createSubjectProgressStore>|null, onError?:(error:Error)=>void, apiBase?:string|null, fetchImpl?:typeof fetch, offlineStorage?:Storage|null, offlineAccess?:ReturnType<typeof createOfflineAccess>, studentPreview?:StudentPreview|null, fullPalestineAvailable?:boolean, referralAttribution?:ReturnType<typeof import('./referral-attribution.js').createReferralAttribution>|null}} SessionOptions */
/** @typedef {import('./auth-client.js').RequestOptions} RequestOptions */

/** @param {unknown} body @returns {AccountFailure} */
function accountFailure(body) {
  if (body && typeof body === "object" && "status" in body && ["invalid", "unavailable", "aborted", "forbidden", "rate-limited", "duplicate", "device-limit", "browser-account-limit"].includes(String(body.status))) {
    // Only this transport boundary narrows the untrusted response after validation.
    const status = /** @type {AccountFailure['status']} */ (body.status);
    const fieldErrors = "fieldErrors" in body && body.fieldErrors && typeof body.fieldErrors === "object"
      ? Object.fromEntries(Object.entries(body.fieldErrors).filter(([, value]) => typeof value === "string")) : undefined;
    return { status, ...( status === "device-limit" ? { error:"وصلت للحدّ المسموح: متصفح كمبيوتر ومتصفح هاتف. لتغيير المتصفح، تواصل مع إدارة خطوة." }
        : "error" in body && typeof body.error === "string" ? { error:body.error } : {}),
      ...( "field" in body && typeof body.field === "string" ? { field:body.field } : {}), ...(fieldErrors ? { fieldErrors } : {}) };
  }
  return unavailableAccountResponse();
}

const accountTypes = new Set(["free", "subscribed", "banned"]);
// Accept legacy account records while all learners retain access.
const availableAccountType = type => type === "subscribed" ? "subscribed" : "free";

/** @param {unknown} account @returns {account is ApiAccount} */
function isApiAccount(account) {
  return Boolean(account) && account !== null && typeof account === "object" && !Array.isArray(account)
    && "id" in account && typeof account.id === "string" && Boolean(account.id.trim())
    && "accountType" in account && accountTypes.has(String(account.accountType))
    && "username" in account && typeof account.username === "string" && Boolean(account.username.trim())
    && isValidVisitorSelection(account);
}

/** @returns {AccountFailure} */
function unavailableAccountResponse() {
  return { status:"unavailable", error:"تعذّر إكمال الطلب. حاول مجددًا." };
}

/** @param {SessionOptions} [options] */
export function createLearnerSession({
  storage = null,
  progressStore = null,
  onError = defaultErrorReporter,
  apiBase = null,
  fetchImpl = globalThis.fetch,
  offlineStorage = null,
  offlineAccess = createOfflineAccess({ storage:offlineStorage }),
  studentPreview = null,
  fullPalestineAvailable = true,
  referralAttribution = null,
} = {}) {
  /** @type {VisitorSelection|null} */
  let visitorSelection = null;
  /** @type {LearnerAccount|null} */
  let activeAccount = null;
  const subscribers = new Set();
  let offline = false;
  let offlineIdentityMismatch = false;
  let restoreInFlight;
  let authRevision = 0;
  const accountApi = apiBase ? createAuthClient({ baseUrl:apiBase, fetchImpl, onError }) : null;

  const persistence = createLearnerStorage(storage, onError, { persistent:!accountApi });
  const saved = persistence.restore();
  if (isValidVisitorSelection(saved.selection)) visitorSelection = Object.freeze({ ...saved.selection });
  if (accountTypes.has(saved.account?.type) && typeof saved.account?.displayName === "string") activeAccount = { ...saved.account, type:availableAccountType(saved.account.type) };
  if (studentPreview) {
    const { curriculum, path, accountType } = studentPreview;
    visitorSelection = Object.freeze({ curriculum, path });
    activeAccount = { progressOwner:"student-preview", type:accountType, displayName:studentPreview.displayName || "طالب تجريبي",
      subscriptionSubjects:readSubscriptionSubjects(studentPreview.subscriptionSubjects),
      homeScenarioId:accountType === "subscribed" ? "student-paid" : "student-free-new" };
  }

  const { save, remove } = persistence;
  // Keep the stored profile intact while production still serves its previous catalog.
  const studySelection = () => !fullPalestineAvailable && visitorSelection?.curriculum === "full-palestinian"
    ? { ...visitorSelection, curriculum:"gaza" } : visitorSelection;
  const notify = () => subscribers.forEach((subscriber) => subscriber());
  /** @type {number|null} */
  let referralAccountId = null;
  let verifiedAccountPhone = "";
  /** @type {string|null} */
  let referralCode = null;
  referralAttribution?.subscribe(() => {
    const code = referralAccountId === null ? null : referralAttribution.getCode(referralAccountId);
    if (code === referralCode) return;
    referralCode = code;
    notify();
  });
  // A browser disconnect locks free study immediately. Only an actual account
  // response clears it; the online event alone never proves connectivity.
  if (accountApi) globalThis.window?.addEventListener("offline", () => { offline = true; notify(); });
  const clearGuestTrial = () => remove(GUEST_TRIAL_STORAGE_KEY);
  const saveActiveAccount = () => activeAccount
    ? save(TEMPORARY_ACCOUNT_STORAGE_KEY, JSON.stringify(activeAccount))
    : remove(TEMPORARY_ACCOUNT_STORAGE_KEY);
  /** @param {ApiAccount|null} account */
  const useApiAccount = (account) => {
    const previous = JSON.stringify([activeAccount, visitorSelection]);
    offlineIdentityMismatch = false;
    activeAccount = account ? {
      progressOwner:`account:${account.id}`,
      type:availableAccountType(account.accountType),
      subscriptionSubjects:readSubscriptionSubjects(account.subscriptionSubjects),
      subscriptionPeriods:account.subscriptionPeriods,
      isOwner:account.isOwner === true,
      offlineReconnectExempt:account.offlineReconnectExempt === true,
      displayName:account.displayName || account.username,
      homeScenarioId:account.accountType === "subscribed" ? "student-paid" : "student-free-new",
    } : null;
    if (account) clearGuestTrial();
    if (account && isValidVisitorSelection(account)) {
      visitorSelection = Object.freeze({ curriculum:account.curriculum, path:account.path });
      save(VISITOR_SELECTION_STORAGE_KEY, JSON.stringify(visitorSelection));
    }
    saveActiveAccount();
    verifiedAccountPhone = account?.phone || "";
    const accountId = Number(account?.id);
    referralAccountId = account && !account.isOwner && account.accountType !== "banned" && Number.isSafeInteger(accountId) && accountId > 0 ? accountId : null;
    referralCode = referralAccountId === null ? null : referralAttribution?.getCode(referralAccountId) ?? null;
    if (referralAccountId !== null && !offline) void referralAttribution?.synchronize(referralAccountId);
    if (previous !== JSON.stringify([activeAccount, visitorSelection])) notify();
  };
  /** @param {import('./auth-client.js').HttpResult} result @param {{optional?:boolean}} [options] @returns {{valid:true, account:ApiAccount|null}|{valid:false, account:null}} */
  const readApiAccount = (result, { optional = false } = {}) => {
    const account = result.body && typeof result.body === "object" && "account" in result.body ? result.body.account : undefined;
    if ((optional && account === null) || isApiAccount(account)) return { valid:true, account };
    onError(new Error("The account service returned an invalid success response."));
    return { valid:false, account:null };
  };
  /** @param {{field:string, value:string}} values @param {RequestOptions} [options] @returns {Promise<AvailabilityResult>} */
  const checkAccountAvailability = async ({ field, value }, { signal } = {}) => {
    if (accountApi) {
      const result = await accountApi.checkAvailability({ field, value }, { signal });
      const body = result.body;
      return result.ok && body && typeof body === "object" && "status" in body && body.status === "available"
        ? { status:"available", field } : accountFailure(body);
    }
    if (!isAccountIdentifierField(field)) return { status:"invalid" };
    const { FIXTURE_ACCOUNTS } = await import("../data/fixture-accounts.js");
    const aliases = new Set(identifierAliases(value));
    const duplicate = FIXTURE_ACCOUNTS.some(({ identifier, email, phone }) => [identifier, email, phone]
      .flatMap((candidate) => identifierAliases(candidate))
      .some((alias) => aliases.has(alias)));
    return duplicate
      ? { status:"duplicate", field, error:duplicateAccountFieldMessage(field) }
      : { status:"available", field };
  };

  const currentScope = now => activeAccount?.subscriptionPeriods
    ? currentPeriodSubjects(activeAccount.subscriptionPeriods,now) : activeAccount?.subscriptionSubjects;
  const effectiveNow = () => accountApi ? offlineAccess.inspect().now : Date.now();
  const paid = scope => activeAccount?.type === 'subscribed' && (!Array.isArray(scope) || scope.length > 0);
  return Object.freeze({
    kind:accountApi ? "http" : "fixture",
    /** @param {{subjectId?:string|null,lessonId?:string|null}|undefined} [key] */
    getAccessState:(key = undefined) => {
      if (!accountApi || !activeAccount) return { allowed:true };
      const grant = offlineAccess.inspect();
      const scope = currentScope(grant.now);
      return { ...grant, allowed:grant.allowed && `account:${grant.account?.id}` === activeAccount.progressOwner
        && (!offline || !offlineIdentityMismatch && (paid(scope) || activeAccount.offlineReconnectExempt)
          && (!key?.subjectId || !key?.lessonId || (paid(scope) && subscriptionCovers(scope,key)) || hasFreeLessonPractice(key))) };
    },
    getEffectiveNow:effectiveNow,
    isOffline:() => offline,
    hasOfflineException:() => activeAccount?.offlineReconnectExempt === true,
    getVisitorSelection:() => {
      const selection = studySelection();
      return selection ? { ...selection } : null;
    },
    /** @param {VisitorSelection} selection */
    saveVisitorSelection(selection) {
      if (!isValidVisitorSelection(selection)) throw new TypeError("visitor selection is invalid");
      visitorSelection = Object.freeze({ curriculum:selection.curriculum, path:selection.path });
      save(VISITOR_SELECTION_STORAGE_KEY, JSON.stringify(visitorSelection));
      return { ...visitorSelection };
    },
    getAccountType:() => activeAccount?.type === "subscribed" && !paid(currentScope(effectiveNow())) ? "free" : activeAccount?.type || "guest",
    /** @param {{subjectId?:string|null,lessonId?:string|null}|string|undefined} [key] */
    hasSuperAccess:(key = undefined) => {
      const scope = currentScope(effectiveNow());
      return paid(scope) && subscriptionCovers(scope,key);
    },
    isOwner:() => Boolean(accountApi && !offline && activeAccount?.isOwner),
    getLearnerProgressOwner:() => activeAccount?.progressOwner || (activeAccount ? `legacy:${activeAccount.displayName}` : "guest"),
    getLearnerDisplayName:() => activeAccount?.displayName || "",
    getReferralAccountId:() => referralAccountId,
    /** @param {string} expectedOwner */
    getSubscriptionContact:(expectedOwner) => {
      const owner = activeAccount?.progressOwner;
      if (!accountApi || activeAccount?.isOwner || owner !== expectedOwner || !owner.startsWith("account:")) return null;
      const accountId = Number(owner.slice("account:".length));
      if (!Number.isSafeInteger(accountId) || accountId <= 0) return null;
      return { accountId, ...(referralAccountId === accountId && verifiedAccountPhone ? {phone:verifiedAccountPhone} : {}), referralCode:referralAttribution?.getCode(accountId) || null };
    },
    getLearnerHomeSnapshot:() => {
      if (!activeAccount) return null;
      const learning = progressStore ? progressStore.getHomeLearning(activeAccount.progressOwner,
        getCourseSubjects(studySelection()).filter(subject => subject.status !== "unpublished").map(subject => getSubjectRoadmap(subject.id)).filter(roadmap => roadmap !== null)) : {
        activity:"none", completion:"not-started", progress:0, mastery:"no-evidence",
        requiredLessonsCompleted:0, requiredLessonsTotal:0, mustReviewCount:0, xp:0, level:1,
        levelXpGoal:200, rank:null, rankTotal:16, questionsSolved:0, dailyStreak:0, curriculumLessonsTotal:72,
      };
      return { actor:"student", account:{ type:activeAccount.type, displayName:activeAccount.displayName }, learning };
    },
    restoreSession() {
      if (!accountApi) return Promise.resolve({ status:"fixture", accountType:activeAccount?.type || "guest" });
      if (restoreInFlight) return restoreInFlight;
      const revision = authRevision;
      restoreInFlight = (async () => {
        const result = await accountApi.restoreSession();
        if (revision !== authRevision) return { status:"superseded", accountType:activeAccount?.type || "guest" };
        const cachedResponse = result.body && typeof result.body === "object" && "offline" in result.body && result.body.offline === true;
        if (cachedResponse || (!result.ok && (result.status === 0 || result.status >= 500))) {
          const grant = offlineAccess.inspect();
          offline = true;
          const cachedAccount = cachedResponse && result.body && typeof result.body === "object" && "account" in result.body
            ? result.body.account : null;
          if (cachedResponse) offlineIdentityMismatch = !isApiAccount(cachedAccount) || cachedAccount.id !== grant.account?.id;
          if (grant.allowed && isApiAccount(grant.account)
            && (!activeAccount || activeAccount.progressOwner === `account:${grant.account.id}`)
            && !offlineIdentityMismatch) {
            useApiAccount({ ...grant.account, isOwner:false });
            return { status:"offline", accountType:availableAccountType(grant.account.accountType) };
          }
          if (!grant.account) useApiAccount(null);
          else notify();
          return { status:"unavailable", accountType:activeAccount?.type || "guest" };
        }
        offline = false;
        if (!result.ok) {
          offlineAccess.revoke();
          useApiAccount(null);
          return { status:"unavailable", accountType:"guest", error:accountFailure(result.body).error || "تعذّر التحقّق من الحساب. حاول مجددًا." };
        }
        const payload = readApiAccount(result, { optional:true });
        if (!payload.valid) return { status:"unavailable", accountType:activeAccount?.type || "guest" };
        if (payload.account) offlineAccess.verify(payload.account, result.serverTime);
        else offlineAccess.revoke();
        useApiAccount(payload.account);
        return { status:payload.account ? "signed-in" : "guest", accountType:payload.account ? availableAccountType(payload.account.accountType) : "guest" };
      })().finally(() => { restoreInFlight = null; });
      return restoreInFlight;
    },
    checkAccountAvailability,
    /** @param {Registration} values @param {RequestOptions} [options] @returns {Promise<AccountResult>} */
    async createAccount({ username, phone, curriculum, path, password }, { signal } = {}) {
      authRevision++;
      const phoneError = validateAccountField("phone", phone);
      if (phoneError) return { status:"invalid", field:"phone", error:phoneError, fieldErrors:{ phone:phoneError } };
      if (accountApi) {
        const invitationCode = await referralAttribution?.getRegistrationCode();
        const result = await accountApi.register({
          username, phone, curriculum, path, password, ...(invitationCode ? { referralCode:invitationCode } : {}),
        }, { signal });
        if (!result.ok) return accountFailure(result.body);
        const payload = readApiAccount(result);
        if (!payload.valid || !payload.account) return unavailableAccountResponse();
        offlineAccess.verify(payload.account, result.serverTime);
        offline = false;
        useApiAccount(payload.account);
        return { status:"created", accountType:availableAccountType(payload.account.accountType) };
      }
      const identifiers = { username, phone };
      for (const [field, value] of Object.entries(identifiers)) {
        if (!value) continue;
        const availability = await checkAccountAvailability({ field, value });
        if (availability.status === "duplicate") return availability;
      }
      activeAccount = { progressOwner:`prototype:${String(username || "").trim().toLowerCase()}`, type:"free", displayName:String(username || "").trim(), homeScenarioId:"student-free-new" };
      clearGuestTrial();
      saveActiveAccount();
      notify();
      return { status:"created", accountType:"free" };
    },
    /** @param {{identifier:string, password:string}} values @param {RequestOptions} [options] @returns {Promise<AccountResult>} */
    async signIn({ identifier, password }, { signal } = {}) {
      authRevision++;
      if (accountApi) {
        const result = await accountApi.signIn({ identifier, password }, { signal });
        if (!result.ok) return accountFailure(result.body);
        const payload = readApiAccount(result);
        if (!payload.valid || !payload.account) return unavailableAccountResponse();
        offlineAccess.verify(payload.account, result.serverTime);
        offline = false;
        useApiAccount(payload.account);
        return { status:"signed-in", accountType:availableAccountType(payload.account.accountType) };
      }
      const normalized = String(identifier || "").trim().toLowerCase();
      const { FIXTURE_ACCOUNTS } = await import("../data/fixture-accounts.js");
      const demo = FIXTURE_ACCOUNTS.find(({ identifier:username, email, phone }) => [username, email, phone].includes(normalized));
      if (!demo || String(password) !== demo.password) return { status:"invalid" };
      activeAccount = { progressOwner:`demo:${demo.identifier}`, type:availableAccountType(demo.type), displayName:demo.displayName, homeScenarioId:demo.homeScenarioId };
      clearGuestTrial();
      saveActiveAccount();
      visitorSelection ||= Object.freeze({ curriculum:"gaza", path:"scientific" });
      save(VISITOR_SELECTION_STORAGE_KEY, JSON.stringify(visitorSelection));
      notify();
      return { status:"signed-in", accountType:availableAccountType(demo.type) };
    },
    signOut() {
      authRevision++;
      if (accountApi) {
        return accountApi.signOut().then((result) => {
          if (!result.ok) return { status:"unavailable", accountType:activeAccount?.type || "guest" };
          offlineAccess.revoke();
          useApiAccount(null);
          return { status:"signed-out", accountType:"guest" };
        });
      }
      useApiAccount(null);
      return { accountType:"guest" };
    },
    subscribe(subscriber) {
      if (typeof subscriber !== "function") throw new TypeError("subscriber must be a function");
      subscribers.add(subscriber);
      return () => subscribers.delete(subscriber);
    },
  });
}
