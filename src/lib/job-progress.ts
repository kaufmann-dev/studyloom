import type { Job, JobCheckpoint, JobKind } from './domain';

const initialStage: Record<JobKind, [stage: string, retry: string]> = {
	session: ['Outlining the session', 'Retry starts the session outline again.'],
	audio: ['Outlining the audio summary', 'Retry starts the audio outline again.'],
	lesson: ['Outlining the lesson', 'Retry starts the lesson outline again.'],
	quiz: ['Outlining the quiz', 'Retry starts the quiz outline again.'],
	chat: ['Writing the chat reply', 'Retry writes the reply again.'],
	summary: ['Writing the overview', 'Retry starts the overview again.'],
	grade: ['Grading written answers', 'Retry grades the written answers again.'],
	ingest: ['Processing the source', 'Retry processes the stored source again.'],
	voice: ['Preparing lesson audio', 'Retry checks for saved explanation clips.'],
	recover: ['Preparing recording recovery', 'Retry checks for interrupted recording segments.'],
	explain: ['Writing explanations', 'Retry keeps the explanations already written.']
};

const units: Record<JobCheckpoint['unit'], [verb: string, singular: string]> = {
	sections: ['Writing', 'section'],
	clips: ['Voicing', 'clip'],
	illustrations: ['Creating', 'illustration'],
	segments: ['Recovering', 'segment'],
	questions: ['Explaining', 'question'],
	pages: ['Reviewing', 'page'],
	slides: ['Reviewing', 'slide'],
	regions: ['Reviewing', 'region']
};

/** Jobs that outline their sources first, then write a few sections at a time. */
const STAGED: JobKind[] = ['lesson', 'quiz', 'audio', 'session'];

function savedStage(job: Job) {
	switch (job.kind) {
		case 'lesson':
			return job.checkpoint?.unit === 'illustrations' ? 'All sections saved' : 'Outline saved';
		case 'quiz':
			return 'Outline saved';
		case 'audio':
			return job.checkpoint?.unit === 'clips' ? 'Script saved' : 'Outline saved';
		case 'session':
			return job.checkpoint?.unit === 'clips' ? 'Session plan saved' : 'Outline saved';
		default:
			return '';
	}
}

/** The counts describe reusable work in this stage. Queuing a retry preserves them. */
export function jobProgressLines(job: Job) {
	const stopped = ['failed', 'cancelled', 'paused'].includes(job.status);
	const [initial, retry] = initialStage[job.kind];
	let stage = initial;
	let saved = '';
	let next = stopped ? retry : '';
	let resumable = false;
	const point = job.checkpoint;
	if (job.checkpointUnavailable) {
		stage = 'Saved progress unavailable';
		next = stopped ? 'Retry checks the saved files.' : '';
	} else if (point) {
		const [verb, unit] = units[point.unit];
		const remaining = point.total - point.saved;
		const count = `${point.saved} of ${point.total} ${point.total === 1 ? unit : point.unit} saved · ${remaining} remaining`;
		saved = [savedStage(job), count].filter(Boolean).join(' · ');
		stage =
			point.next === null
				? 'Finishing up'
				: point.last
					? `${verb} ${point.unit} ${point.next}–${point.last} of ${point.total}`
					: `${verb} ${unit} ${point.next} of ${point.total}`;
		resumable = Boolean(savedStage(job) || point.saved || job.review);
		next = !stopped
			? ''
			: point.next === null
				? 'Resume to finish the job.'
				: `${resumable ? 'Resume' : 'Retry'} from ${unit} ${point.next}.`;
	} else if (job.status === 'running' && STAGED.includes(job.kind)) {
		saved = 'The outline is saved when complete.';
	}
	if (
		job.kind === 'ingest' &&
		(!point || job.status === 'running') &&
		job.progress &&
		!job.checkpointUnavailable
	) {
		stage = job.progress;
	}
	if (stopped && !job.checkpointUnavailable) {
		stage =
			stage === 'Finishing up'
				? 'Ready to finish'
				: `Interrupted while ${stage[0].toLowerCase()}${stage.slice(1)}`;
	}
	if (job.status === 'queued') {
		stage = job.progress || 'Waiting to start';
		if (point)
			next =
				point.next === null
					? 'Ready to finish.'
					: `Continuing from ${units[point.unit][1]} ${point.next}.`;
	}
	return { stage, saved, next, resumable };
}
