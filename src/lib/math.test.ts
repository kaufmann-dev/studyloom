import { Marked } from 'marked';
import { describe, expect, it } from 'vitest';
import { markedMath } from './math';

const markdown = new Marked(markedMath());
const render = (text: string) => markdown.parse(text, { async: false });
const formulas = (html: string) => html.match(/class="katex"/g)?.length ?? 0;

describe('markedMath', () => {
	it('ends a formula at its own closing dollar, whatever follows it', () => {
		const html = render(
			'$42/40 \\approx 1{,}05$; $17/64 \\approx 0{,}27$; die $x$-Achse ($G = U - K$).'
		);
		expect(formulas(html)).toBe(4);
		expect(html).not.toContain('katex-error');
		expect(html).not.toContain('$');
	});

	it('renders a formula in a single line of inline text, such as a choice option', () => {
		const html = markdown.parseInline('$K = 0{,}80 \\cdot x + 23.000$', { async: false });
		expect(formulas(html)).toBe(1);
		expect(html).not.toContain('katex-error');
		expect(html).not.toContain('$');
	});

	it('leaves amounts and escaped dollar signs as text', () => {
		expect(render('kostet $5 und $10 heute')).toBe('<p>kostet $5 und $10 heute</p>\n');
		expect(render('kostet \\$5 oder \\$x\\$')).toBe('<p>kostet $5 oder $x$</p>\n');
	});

	it('displays $$ formulas inline and on their own lines', () => {
		expect(render('Es gilt $$a^2 + b^2 = c^2$$ immer.')).toContain('katex-display');
		expect(render('$$\n\\frac{E}{K}\n$$\n\nText')).toMatch(/^<span class="katex-display">/);
	});

	it('shows a formula KaTeX cannot read as its source in the text colour', () => {
		const html = render('$\\frac{1}$');
		expect(html).toContain('class="katex-error"');
		expect(html).toContain('style="color:inherit"');
	});
});
