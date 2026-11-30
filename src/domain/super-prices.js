export const SUPER_SUBJECT_PRICE_ILS = 15;
export const SUPER_BUNDLE_PRICE_ILS = 100;

export const superPriceIls = subjects => subjects == null
  ? SUPER_BUNDLE_PRICE_ILS : subjects.length * SUPER_SUBJECT_PRICE_ILS;
