import type { Job, JobCheckpoint, JobKind } from './domain';

const initialStage: Record<JobKind, [stage: string, retry: string]> = {
	session: ['Writing the session plan', 'Retry starts the session plan again.'],
	audio: ['Writing the audio script', 'Retry starts the script again.'],
	lesson: ['Outlining the lesson', 'Retry starts the lesson outline again.'],
	quiz: ['Outlining the quiz', 'Retry starts the quiz outline again.'],
	chat: ['Writing the chat reply', 'Retry writes the reply again.'],
	summary: ['Writing the overview', 'Retry starts the overview again.'],
	grade: ['Grading written answers', 'Retry grades the written answers again.'],
	ingest: ['Processing the source', 'Retry processes the stored source again.'],
	voice: ['Preparing lesson audio', 'Retry checks for saved explanation clips.'],
	recover: ['Preparing recording recovery', 'Retry checks for interrupted recording segments.']
};

const units: Record<JobCheckpoint['unit'], [verb: string, singular: string]> = {
	chapters: ['Writing', 'chapter'],
	parts: ['Writing', 'part'],
	clips: ['Voicing', 'clip'],
	illustrations: ['Creating', 'illustration'],
	segments: ['Recovering', 'segment'],
	pages: ['Reviewing', 'page'],
	slides: ['Reviewing', 'slide'],
	regions: ['Reviewing', 'region']
};

function savedStage(job: Job) {
	switch (job.kind) {
		case 'lesson':
			return job.checkpoint?.unit === 'illustrations' ? 'All chapters saved' : 'Outline saved';
		case 'quiz':
			return 'Outline saved';
		case 'audio':
			return 'Script saved';
		case 'session':
			return 'Session plan saved';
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
			point.next === null ? 'Finishing up' : `${verb} ${unit} ${point.next} of ${point.total}`;
		resumable = Boolean(savedStage(job) || point.saved || job.review);
		next = !stopped
			? ''
			: point.next === null
				? 'Resume to finish the job.'
				: `${resumable ? 'Resume' : 'Retry'} from ${unit} ${point.next}.`;
	} else if (job.status === 'running' && (job.kind === 'session' || job.kind === 'audio')) {
		saved =
			job.kind === 'session'
				? 'The plan is saved when complete.'
				: 'The script is saved when complete.';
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
