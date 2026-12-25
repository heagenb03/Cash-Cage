/** Round to whole cents. Normalises -0 to 0 so a zero difference never formats as "-$0.00". */
export const roundCents = (n: number): number => Math.round(n * 100) / 100 || 0;
