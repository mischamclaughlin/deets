import { evaluatePixelExpression } from "./arithmetic.ts";

/** Apply the editable control’s precision and range. */
export function evaluateSliderExpression(input: string, min: number, max: number, precision = 0): number {
    const value = evaluatePixelExpression(input, precision);
    if (value < min || value > max) throw new Error(`Enter a value from ${min} to ${max}.`);
    return value;
}
