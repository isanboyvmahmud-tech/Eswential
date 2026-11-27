import { UNITS_1_15 } from "./units-1-15.js";
import { UNITS_16_30 } from "./units-16-30.js";

export const ESSENTIAL_BOOK_1 = [...UNITS_1_15, ...UNITS_16_30];

export function getUnit(unitNumber) {
  return ESSENTIAL_BOOK_1.find((u) => u.unit === Number(unitNumber)) || ESSENTIAL_BOOK_1[0];
}

export function getTotalWords() {
  return ESSENTIAL_BOOK_1.reduce((acc, u) => acc + u.words.length, 0);
}
