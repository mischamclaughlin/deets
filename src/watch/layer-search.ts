export function layerSearchTerms(text: string): string[] {
    return text.toLocaleLowerCase("en-GB").match(/[\p{L}\p{N}]+/gu) ?? [];
}

export function matchesLayerSearch(terms: readonly string[], ...fields: (string | undefined)[]): boolean {
    if (!terms.length) return true;
    const words = layerSearchTerms(fields.join(" "));
    return terms.every((term) => words.some((word) => word.startsWith(term) || term === word + "s"));
}
