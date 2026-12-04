import type { Citation, Snapshot } from '../domain';

// Line breaks and table padding differ between a chunk and a quote of it; the words must not.
const flat = (text: string) => text.replace(/\s+/g, ' ').trim();

/**
 * The citations the sources bear out. A quote found in another chunk of the same source moves
 * the citation there; a quote found nowhere is dropped and its locator kept; a citation whose
 * locator is unknown and whose quote is found nowhere is dropped. Rejects only when none is left.
 */
export function supportedCitations(
	citations: Citation[],
	snapshot: Snapshot,
	where: string
): Citation[] {
	const supported = citations.flatMap((citation): Citation[] => {
		const material = snapshot.find((m) => m.id === citation.materialId);
		if (!material) return [];
		const chunk = material.chunks.find((c) => c.locator === citation.locator);
		const quote = citation.quote && flat(citation.quote);
		if (chunk && (!quote || flat(chunk.text).includes(quote))) return [citation];
		const quoted = quote && material.chunks.find((c) => flat(c.text).includes(quote));
		if (quoted) return [{ ...citation, locator: quoted.locator }];
		return chunk ? [{ materialId: citation.materialId, locator: citation.locator }] : [];
	});
	if (!supported.length)
		throw new Error(
			`${where} cites nothing that is in sources.json. Cite materialId and locator pairs from it.`
		);
	return supported;
}
