import { Calendar, Check, CircleAlert, Clock } from '@lucide/svelte';
import type { BadgeVariant } from '#lib/components/ui/badge/index.js';
import type { Urgency } from '#lib/tasks.js';

interface Tone {
	icon: typeof Calendar;
	badge: BadgeVariant;
	/** A task card, marked in the color when it needs attention. */
	row: string;
	/** A chip in the calendar, solid because it can lie over lines. */
	chip: string;
	line: string;
	dot: string;
}

const urgent: Tone = {
	icon: CircleAlert,
	badge: 'destructive',
	row: 'bg-urgent',
	chip: 'bg-background tint-destructive-tag text-destructive-tag-foreground',
	line: 'border-destructive',
	dot: 'bg-destructive'
};
const neutral: Tone = {
	icon: Calendar,
	badge: 'secondary',
	row: 'bg-card',
	chip: 'bg-background tint-muted text-foreground hover:tint-accent',
	line: 'border-muted-foreground',
	dot: 'bg-muted-foreground'
};

/** How each urgency looks. Red is reserved for tasks that need attention now. */
export const TONES: Record<Urgency, Tone> = {
	overdue: urgent,
	today: urgent,
	soon: {
		icon: Clock,
		badge: 'warning',
		row: 'bg-soon',
		chip: 'bg-background tint-warning-tag text-warning-tag-foreground',
		line: 'border-warning',
		dot: 'bg-warning'
	},
	later: neutral,
	opening: neutral,
	done: {
		...neutral,
		icon: Check,
		chip: 'bg-background tint-muted text-muted-foreground line-through hover:tint-accent'
	}
};
