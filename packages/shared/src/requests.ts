import { z } from 'zod';
import { linksSchema } from './links.js';

/* ---------- Requests from people who don't build (D218) ---------- */

export const requestKindSchema = z.enum(['feature', 'change', 'bug']);
export type RequestKind = z.infer<typeof requestKindSchema>;
export const requestSizeSchema = z.enum(['S', 'M', 'L']);
export type RequestSize = z.infer<typeof requestSizeSchema>;

export const requestStatusSchema = z.enum([
  /** Waiting for a developer to look at it. */
  'review',
  /** A developer asked the person something. */
  'question',
  /** Accepted, but large or sensitive: someone who may approve says yes first. */
  'approval',
  'accepted',
  'building',
  /** Ready for the person who asked to try. */
  'try',
  'done',
  'later',
  'declined',
  /** Taken back by the person who asked. */
  'withdrawn',
]);
export type RequestStatus = z.infer<typeof requestStatusSchema>;

const line = (max: number) =>
  z
    .string()
    .trim()
    .transform((v) => v.slice(0, max));

/** A day, without a time: 2027-01-15. */
export const daySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date')
  .refine((d) => new Date(`${d}T00:00:00Z`).toJSON()?.startsWith(d), 'Pick a date');

/** What the person sends: written by the AI from the talk, and theirs to edit. */
export const requestTextSchema = z.object({
  title: z.string().trim().min(1, 'Give it a name').max(120),
  why: z.string().trim().min(1, 'Say why it is needed').max(4_000),
  doneWhen: z.array(z.string().trim().min(1).max(300)).min(1, 'Say when it is done').max(10),
  /** In their own words: "before 15 January". */
  due: z.string().trim().max(80).nullable().default(null),
  /** The deadline as a date, when there is one (D220). */
  dueOn: daySchema.nullable().default(null),
  /** Where more about it is: a ticket, a page, a design (D267). */
  links: linksSchema.default([]),
});
export type RequestText = z.infer<typeof requestTextSchema>;

/** For developers only: never told to the person who asked. */
export const requestNotesSchema = z.object({
  touches: line(2_000).default(''),
  plan: line(4_000).default(''),
  risks: line(2_000).default(''),
  /** Who would do it when it is one small task. */
  role: z.enum(['backend', 'frontend']).catch('backend').default('backend'),
});
export type RequestNotes = z.infer<typeof requestNotesSchema>;

/** The notes as kept with a request: the AI's first look, or what a developer saved (D253). */
export const keptNotesSchema = requestNotesSchema.extend({ agreed: z.boolean().default(false) });

/** How a new request finds who handles it (D253). */
export const requestAssignSchema = z.enum([
  /** Worklyn names someone; whoever accepts it confirms or picks another. */
  'suggest',
  /** Worklyn gives it to them at once. */
  'auto',
  /** Whoever accepts it. */
  'anyone',
]);
export type RequestAssign = z.infer<typeof requestAssignSchema>;
export const requestAssignInputSchema = z.object({ assign: requestAssignSchema });

/** Found in a developer's chat about a request (D253); saved only when they press the button. */
export const requestSolutionSchema = z.object({
  solution: z.string().trim().min(1, 'Write the solution').max(4_000),
  touches: line(2_000).default(''),
  risks: line(2_000).default(''),
  size: requestSizeSchema.catch('M'),
  sensitive: z.boolean().catch(false),
});
export type RequestSolution = z.infer<typeof requestSolutionSchema>;

const NO_NOTES: RequestNotes = { touches: '', plan: '', risks: '', role: 'backend' };

export const requestDraftSchema = requestTextSchema.extend({
  /** The number of the request from this chat it replaces, when there are several (D221). */
  changes: z.number().int().nullable().catch(null).default(null),
  dueOn: daySchema.nullable().catch(null).default(null),
  links: linksSchema.catch([]).default([]),
  kind: requestKindSchema.catch('feature'),
  size: requestSizeSchema.catch('M'),
  /** Payments, personal data, access or legal: needs an approval, whatever its size. */
  sensitive: z.boolean().catch(false),
  dev: requestNotesSchema.catch(NO_NOTES).default(NO_NOTES),
});
export type RequestDraft = z.infer<typeof requestDraftSchema>;

/** One big need as several requests (D221), the first one first. */
export const requestSplitSchema = z.object({
  title: line(120).pipe(z.string().min(1)),
  requests: z.array(requestDraftSchema).min(2).max(6),
});
export type RequestSplit = z.infer<typeof requestSplitSchema>;

/** What a draft shows (D219): a screen of this size, or a page for a flow, a table or an API. */
export const draftDeviceSchema = z.enum(['phone', 'web', 'desktop', 'page']);
export type DraftDevice = z.infer<typeof draftDeviceSchema>;

/** The first line of a draft, written by the AI. */
export const draftHeadSchema = z.object({
  title: line(80).pipe(z.string().min(1)),
  device: draftDeviceSchema.catch('page'),
  /** The UI kit it is made from (D254): the name of its file. */
  kit: line(120).nullish().catch(null),
});

export const requestDraftViewSchema = z.object({
  id: z.string(),
  version: z.number().int(),
  title: z.string(),
  device: draftDeviceSchema,
  confirmed: z.boolean(),
});
export type RequestDraftView = z.infer<typeof requestDraftViewSchema>;

const requestFileSchema = z.object({
  id: z.string(),
  name: z.string(),
  mime: z.string(),
  size: z.number(),
});

const requestPersonSchema = z.object({
  id: z.string(),
  name: z.string(),
  avatarUrl: z.string().nullable(),
});
export type RequestPerson = z.infer<typeof requestPersonSchema>;

/** Someone who could handle it, and why (D253). */
const requestCandidateSchema = z.object({
  person: requestPersonSchema,
  /** Open requests they handle. */
  open: z.number().int(),
  /** The request this follows, when they handled it. */
  before: z.number().int().nullable(),
  /** The newest one they finished in this project. */
  last: z.number().int().nullable(),
});
export type RequestCandidate = z.infer<typeof requestCandidateSchema>;

export const requestEventSchema = z.object({
  id: z.string(),
  kind: z.enum([
    'sent',
    'changed',
    'asked',
    'answered',
    'accepted',
    'needs_approval',
    'approved',
    'started',
    'finished',
    'ready',
    'change_asked',
    'confirmed',
    'later',
    'declined',
    'withdrawn',
    /** Someone wrote something: nothing else changes. */
    'said',
    /** Another deadline, or another developer (D220). */
    'date',
    'taken',
    /** Given to someone, by a person or by Worklyn (D253). */
    'assigned',
    /** A developer saved how it is built (D253); only developers see it. */
    'solved',
    /** Someone else needs it too, or asks for it now that the first person doesn't (D221). */
    'joined',
    'handed',
    /** Developers who help now (D222). */
    'team',
    /** Business looked at a client's request and passed it on (D230). */
    'passed',
  ]),
  by: requestPersonSchema.nullable(),
  text: z.string(),
  /** Only the team sees it, not the client (D224). */
  internal: z.boolean(),
  /** Corrected, or taken back, by who wrote it (D225). */
  edited: z.boolean(),
  removed: z.boolean(),
  /** The person looking wrote it, and may correct it or take it back. */
  mine: z.boolean(),
  attachments: z.array(requestFileSchema),
  createdAt: z.string(),
});
export type RequestEvent = z.infer<typeof requestEventSchema>;

/** What the person looking may do now; the server decides, and checks again. */
export const requestRightsSchema = z.object({
  /** Accept, ask, set aside or decline. */
  review: z.boolean(),
  /** Look at a client's request first: ask, or pass it to the developers (D230). */
  check: z.boolean(),
  approve: z.boolean(),
  start: z.boolean(),
  ready: z.boolean(),
  answer: z.boolean(),
  /** Say it is good, or what should change. */
  confirm: z.boolean(),
  withdraw: z.boolean(),
  /** Change what is asked, until a developer took it (D225). */
  edit: z.boolean(),
  /** Delete it for good: whoever asked before anyone answered, or an owner. */
  remove: z.boolean(),
  /** Write in its conversation. */
  say: z.boolean(),
  /** Change the deadline. */
  date: z.boolean(),
  /** Handle it in place of someone else. */
  take: z.boolean(),
  /** Give it to someone (D253). */
  give: z.boolean(),
  /** Save how it is built (D253). */
  solve: z.boolean(),
  /** Say "I need this too", or take that back. */
  join: z.boolean(),
  /** Choose who helps. */
  team: z.boolean(),
  /** It is done: ask for a fix or a change that follows it (D227). */
  followUp: z.boolean(),
});
export type RequestRights = z.infer<typeof requestRightsSchema>;

/** Another request, as a link to it. */
const requestLinkSchema = z.object({
  id: z.string(),
  number: z.number().int(),
  title: z.string(),
  status: requestStatusSchema,
});
export type RequestLink = z.infer<typeof requestLinkSchema>;

/** What is going on while it is built, in words for everyone (D220). */
export const requestDoingSchema = z.enum([
  'planning',
  'working',
  'checking',
  'stuck',
  'preparing',
  'change',
]);
export type RequestDoing = z.infer<typeof requestDoingSchema>;

export const requestSummarySchema = z.object({
  id: z.string(),
  number: z.number().int(),
  projectId: z.string(),
  projectName: z.string(),
  kind: requestKindSchema,
  title: z.string(),
  /** What it is for, cut to a few lines. */
  about: z.string(),
  /** What it looks like (D264): the draft it was sent with, or else its first picture. */
  picture: z
    .discriminatedUnion('kind', [
      z.object({ kind: z.literal('draft'), id: z.string(), device: draftDeviceSchema }),
      z.object({ kind: z.literal('image'), id: z.string() }),
    ])
    .nullable(),
  /** How many files came with it. */
  files: z.number().int(),
  links: z.array(z.string()),
  status: requestStatusSchema,
  size: requestSizeSchema,
  due: z.string().nullable(),
  dueOn: z.string().nullable(),
  by: requestPersonSchema.nullable(),
  /** The client's company it came from (D224); null: the team. */
  client: z.string().nullable(),
  /** The developer who took it: the one who answers for it. */
  handler: requestPersonSchema.nullable(),
  /** The others who work on it (D222): who was asked to help, and whose tasks it has. */
  team: z.array(requestPersonSchema),
  /** Only while it is built: what is going on, and how many parts are done. */
  progress: z
    .object({ doing: requestDoingSchema, done: z.number().int(), parts: z.number().int() })
    .nullable(),
  /** How many others need it too, and whether the person looking is one (D221). */
  also: z.number().int(),
  joined: z.boolean(),
  canJoin: z.boolean(),
  /** The bigger need it is a part of. */
  need: z
    .object({ id: z.string(), title: z.string(), part: z.number().int(), of: z.number().int() })
    .nullable(),
  /** The finished one it fixes or changes (D227). */
  follows: requestLinkSchema.nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** It waits for the person looking. */
  needsYou: z.boolean(),
  /** Business looks at it before the developers get it (D230); never told to a client. */
  checking: z.boolean(),
});
export type RequestSummary = z.infer<typeof requestSummarySchema>;

export const requestSchema = requestSummarySchema.extend({
  why: z.string(),
  doneWhen: z.array(z.string()),
  sensitive: z.boolean(),
  tryNote: z.string(),
  attachments: z.array(requestFileSchema),
  /** What the person confirmed, when a draft was drawn. */
  draft: requestDraftViewSchema.nullable(),
  events: z.array(requestEventSchema),
  /** The chat it came from; only told to the person whose chat it is. */
  conversationId: z.string().nullable(),
  /** Who else needs it. */
  others: z.array(requestPersonSchema),
  /** The parts of the same need, this one too, in order. */
  parts: z.array(requestLinkSchema),
  /** What was asked for after it was done (D227). */
  later: z.array(requestLinkSchema),
  can: requestRightsSchema,
  /** For developers only; null for everyone else. */
  dev: keptNotesSchema
    .extend({
      goalId: z.string().nullable(),
      taskId: z.string().nullable(),
      /** The agents' work is finished: time to tell the person where to try it. */
      workDone: z.boolean(),
      /** What the agents said when they finished, with what is still open. */
      /** Who does which share of the work, with which AIs and machines (D222). */
      crew: z.array(
        z.object({
          person: requestPersonSchema.nullable(),
          parts: z.number().int(),
          done: z.number().int(),
          engines: z.array(z.string()),
          machines: z.array(z.string()),
        }),
      ),
      /** Who was asked to help, and who can be. */
      helpers: z.array(z.string()),
      mates: z.array(requestPersonSchema),
      /** Who could handle it, the best first, for whoever may give it (D253). */
      candidates: z.array(requestCandidateSchema),
      suggested: z.string().nullable(),
      reports: z.array(z.object({ title: z.string(), text: z.string() })),
    })
    .nullable(),
});
export type Request = z.infer<typeof requestSchema>;

/** Send the request the AI wrote in a chat, as edited by the person. */
export const sendRequestSchema = z.object({
  conversationId: z.string().min(1).max(64),
  messageId: z.string().min(1).max(64),
  text: requestTextSchema,
});
export type SendRequestInput = z.input<typeof sendRequestSchema>;

/** A request written by hand (D224): how clients ask, without the AI. */
export const requestFormSchema = z.object({
  projectId: z.string().min(1).max(64),
  kind: requestKindSchema,
  text: requestTextSchema,
  attachmentIds: z.array(z.string().max(64)).max(8).default([]),
});
export type RequestFormInput = z.input<typeof requestFormSchema>;

/** Send the parts of a big need (D221): only the ones the person kept. */
export const sendPartsSchema = z.object({
  conversationId: z.string().min(1).max(64),
  messageId: z.string().min(1).max(64),
  parts: z
    .array(z.object({ part: z.number().int().min(0).max(5), text: requestTextSchema }))
    .min(1, 'Keep at least one part')
    .max(6)
    .refine((l) => new Set(l.map((p) => p.part)).size === l.length, 'A part is there twice'),
});
export type SendPartsInput = z.input<typeof sendPartsSchema>;

const said = (message: string) => z.string().trim().min(1, message).max(4_000);
/** Pictures or files that go with the words. */
const attachmentIds = z.array(z.string().max(64)).max(8).default([]);
/** After it is done: what doesn't work, or what should be a bit different (D227). */
export const followUpSchema = z.object({
  kind: z.enum(['bug', 'change']),
  text: said('Say what is wrong, or what should change'),
  attachmentIds,
});
export type FollowUpInput = z.input<typeof followUpSchema>;

/** How the work starts: a goal the Manager plans, or one task. */
const how = z.enum(['goal', 'task']);

export const requestActionSchema = z.discriminatedUnion('do', [
  z.object({
    do: z.literal('accept'),
    size: requestSizeSchema,
    sensitive: z.boolean(),
    /** Start now, when no approval is needed; null: only accept it. */
    start: how.nullable(),
    /** Who handles it (D253), who then starts it too; left out: whoever accepts it. */
    handlerId: z.string().min(1).max(64).optional(),
  }),
  /** To the developers, with a word for them when it helps (D230). */
  z.object({ do: z.literal('pass'), text: z.string().trim().max(4_000).default('') }),
  z.object({ do: z.literal('ask'), text: said('Write your question') }),
  z.object({ do: z.literal('later'), text: said('Say why') }),
  z.object({ do: z.literal('decline'), text: said('Say why') }),
  z.object({ do: z.literal('approve') }),
  z.object({ do: z.literal('start'), as: how }),
  z.object({ do: z.literal('ready'), text: said('Say where to try it'), attachmentIds }),
  z.object({ do: z.literal('answer'), text: said('Write your answer') }),
  z.object({ do: z.literal('confirm') }),
  z.object({ do: z.literal('change'), text: said('Say what should change'), attachmentIds }),
  z.object({ do: z.literal('withdraw') }),
  z.object({ do: z.literal('date'), dueOn: daySchema.nullable() }),
  z.object({ do: z.literal('take') }),
  z.object({ do: z.literal('give'), userId: z.string().min(1).max(64) }),
  requestSolutionSchema.extend({ do: z.literal('solution') }),
  /** Everyone who helps: replaces who did. */
  z.object({ do: z.literal('team'), userIds: z.array(z.string().max(64)).max(20) }),
  z.object({ do: z.literal('join') }),
  z.object({ do: z.literal('leave') }),
  z.object({
    do: z.literal('say'),
    text: said('Write something'),
    attachmentIds,
    /** Only for the team, on a client's request (D224). */
    internal: z.boolean().default(false),
  }),
  /** Whoever asked changes what they ask (D225). */
  z.object({
    do: z.literal('edit'),
    kind: requestKindSchema,
    text: requestTextSchema,
    /** Every file it has from now on. */
    attachmentIds: z.array(z.string().max(64)).max(20),
    /** `updatedAt` of what they changed: nobody's change is lost by accident. */
    seenAt: z.string().max(40),
  }),
  z.object({ do: z.literal('resay'), eventId: z.string().max(64), text: said('Write something') }),
  z.object({ do: z.literal('unsay'), eventId: z.string().max(64) }),
]);
export type RequestAction = z.infer<typeof requestActionSchema>;
export type RequestActionInput = z.input<typeof requestActionSchema>;

/** The request a goal or task was started for, on its page (D249). */
export interface WorkRequest {
  id: string;
  number: number;
  title: string;
  draft: RequestDraftView | null;
}

/** One chat's drafts, by its newest (D220). */
export interface DraftListItem extends RequestDraftView {
  projectId: string;
  projectName: string;
  conversationId: string;
  createdAt: string;
  /** The request it was sent with, if any. */
  request: { id: string; number: number } | null;
}

/** Languages the AI can be told to answer in. */
export const REQUEST_LANGUAGES = {
  en: 'English',
  km: 'Khmer',
  ko: 'Korean',
  zh: 'Chinese',
  ja: 'Japanese',
  vi: 'Vietnamese',
  th: 'Thai',
  id: 'Indonesian',
  hi: 'Hindi',
  ar: 'Arabic',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
  pt: 'Portuguese',
  ru: 'Russian',
} as const;
export const requestLanguageSchema = z.enum(
  Object.keys(REQUEST_LANGUAGES) as [keyof typeof REQUEST_LANGUAGES],
);
export type RequestLanguage = keyof typeof REQUEST_LANGUAGES;

export const askingSettingsInputSchema = z
  .object({ news: z.enum(['all', 'needs']), language: requestLanguageSchema.nullable() })
  .partial();
export type AskingSettingsInput = z.infer<typeof askingSettingsInputSchema>;

/** How someone asks and hears about their requests (D220). */
export interface AskingSettings {
  news: 'all' | 'needs';
  /** Null: the language they write in. */
  language: RequestLanguage | null;
  /** Messages sent in the last 24 hours, and how many they may send; null: no limit. */
  asked: number;
  limit: number | null;
}

/** A project as people who don't build see it: a name, nothing about its code. */
export interface RequestProject {
  id: string;
  name: string;
}
