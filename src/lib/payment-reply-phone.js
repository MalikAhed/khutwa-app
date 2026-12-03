// WhatsApp addresses use international digits. A local Palestinian mobile uses 05 plus eight digits.
export function normalizePaymentReplyPhone(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || value.length > 48) return undefined;
  const text = value.normalize('NFKC').trim();
  if (!text) return null;
  let digits = text.replace(/[٠-٩۰-۹]/gu,char => String(char.charCodeAt(0) % 16))
    .replace(/[ ()-]/g,'');
  if (/^05\d{8}$/.test(digits)) digits = '970'+digits.slice(1);
  else digits = digits.replace(/^(?:\+|00)/,'');
  return /^[1-9]\d{7,14}$/.test(digits) ? digits : undefined;
}
