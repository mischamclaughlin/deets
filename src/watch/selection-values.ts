/** A control can show a value only when every applicable layer shares it. */
export function commonValue<T>(values: readonly T[]): T | undefined {
    const first = values[0];
    return values.every((value) => value === first) ? first : undefined;
}
