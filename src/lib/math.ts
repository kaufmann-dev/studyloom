import katex from 'katex';
import type { MarkedExtension, Tokens } from 'marked';

// Pandoc's dollar rules: an opening $ has a non-space character to its right, a closing $ has one
// to its left and no digit after it, and an unescaped $ never sits inside a formula. So
// "$a$; $b$", "$x$-axis" and "($x$)" are formulas, and "$5 and $10" stays text.
const INLINE = /^\$(?![\s$])((?:\\.|[^\\\n$])*?(?:\\.|[^\s\\$]))\$(?!\d)/;
const INLINE_DISPLAY = /^\$\$((?:\\[^]|[^\\$])+?)\$\$/;
const BLOCK = /^\$\$\n((?:\\[^]|[^\\])+?)\n\$\$(?:\n|$)/;

const render = (text: string, displayMode: boolean) =>
	katex.renderToString(text, {
		displayMode,
		// HTML output only: the sanitiser removes MathML.
		output: 'html',
		// A formula KaTeX cannot read shows its source in the text colour: red means urgency.
		throwOnError: false,
		errorColor: 'inherit'
	});

/** LaTeX math for marked: `$…$` inline, `$$…$$` displayed, `\$` a dollar sign. */
export function markedMath(): MarkedExtension {
	return {
		extensions: [
			{
				name: 'blockMath',
				level: 'block',
				tokenizer(src) {
					const match = BLOCK.exec(src);
					if (match) return { type: 'blockMath', raw: match[0], text: match[1].trim() };
				},
				renderer: (token: Tokens.Generic) => `${render(token.text, true)}\n`
			},
			{
				name: 'inlineMath',
				level: 'inline',
				start: (src) => src.indexOf('$'),
				tokenizer(src) {
					const display = INLINE_DISPLAY.exec(src);
					const match = display ?? INLINE.exec(src);
					if (match)
						return { type: 'inlineMath', raw: match[0], text: match[1].trim(), display: !!display };
				},
				renderer: (token: Tokens.Generic) => render(token.text, token.display)
			}
		]
	};
}
