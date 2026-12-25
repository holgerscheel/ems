// The choices of the "Format" dialog, and how numbers are written.

export interface Format {
  /** Number of decimals */
  score: number;
  weights: number;
  intensities: number;
  slacks: number;
  /** Show weights p_i, q_r, or virtual inputs and outputs p_i x_oi, q_r y_or */
  weightsAs: "pure" | "virtual";
}

export const defaultFormat: Format = { score: 2, weights: 6, intensities: 2, slacks: 2, weightsAs: "pure" };

/**
 * Uses the decimal separator of the system, so that copied numbers fit the local spreadsheet.
 * Digits are not grouped for the same reason.
 */
export const formatNumber = (value: number, decimals: number) =>
  value.toLocaleString(undefined, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
    useGrouping: false,
    signDisplay: "negative", // writes 0.00 instead of -0.00
  });

/** Data as entered, without rounding that would be visible. */
export const formatData = (value: number) =>
  value.toLocaleString(undefined, { maximumFractionDigits: 10, useGrouping: false });
