// Texts about the weights restrictions that are open.
import type { WeightsRestrictions } from "./types.ts";

/** More names than this are not listed. */
const MAX_NAMES = 3;

/** Tells the user which restrictions are open. An Excel file with data may have brought them along. */
export function describeRestrictions(restrictions: WeightsRestrictions | null): string {
  if (!restrictions) return "no restrictions opened";
  const count = restrictions.rowNames.length;
  return `${count} ${count === 1 ? "restriction" : "restrictions"} from ${restrictions.name}`;
}

/** Notice about restrictions with coefficients for both inputs and outputs, or "" if there are none. */
export function linkedRestrictionsNotice({ rowNames, wp, wq }: WeightsRestrictions): string {
  const isUsed = (coefficients: number[]) => coefficients.some(c => c !== 0);
  const linked = rowNames.filter((_, k) => isUsed(wp[k]) && isUsed(wq[k]));
  if (linked.length === 0) return "";
  const more = linked.length > MAX_NAMES ? ` and ${linked.length - MAX_NAMES} more` : "";
  return "The weights restrictions contain AR II type restrictions, which link inputs and outputs: "
    + `${linked.slice(0, MAX_NAMES).join(", ")}${more}. Efficiency scores may be misstated.`;
}
