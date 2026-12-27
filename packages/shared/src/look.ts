import { z } from 'zod';
import { aiChoiceSchema } from './engines.js';

/* ---------- What a project looks like, and what it should look like (D248) ---------- */

export const lookColorSchema = z.object({ name: z.string(), value: z.string() });
export type LookColor = z.infer<typeof lookColorSchema>;

/** Read from the repository, without an AI. */
export const appLookSchema = z.object({
  /** Its folder; '' = the whole repository. */
  path: z.string(),
  colors: z.array(lookColorSchema),
  dark: z.boolean(),
  fonts: z.array(z.string()),
  /** As written: "12px", "rounded-lg"; most used first. */
  corners: z.array(z.string()),
  /** Names of shared parts: button, card, table… */
  parts: z.array(z.string()),
  /** Files that draw the menu, header and page frame. */
  frame: z.array(z.string()),
  logos: z.array(z.string()),
  screens: z.array(z.string()),
  screenCount: z.number(),
  styleFiles: z.array(z.string()),
});
export type AppLook = z.infer<typeof appLookSchema>;
export const projectLookSchema = z.object({
  /** How many files the repository has; a new one has too few to read. */
  files: z.number(),
  apps: z.array(appLookSchema),
});
export type ProjectLook = z.infer<typeof projectLookSchema>;

export const BRAND_CORNERS = ['square', 'soft', 'round'] as const;
export const BRAND_MAX_COLORS = 8;

/** The team's short brand guide: what the AI must keep to, whatever it finds in the code. */
export const brandSchema = z.object({
  colors: z
    .array(
      z.object({
        name: z.string().trim().min(1, 'Name each colour').max(30),
        value: z
          .string()
          .trim()
          .toLowerCase()
          .regex(/^#[0-9a-f]{6}$/, 'A colour like #1f3bdb'),
      }),
    )
    .max(BRAND_MAX_COLORS)
    .default([]),
  font: z.string().trim().max(60).default(''),
  corners: z.enum(BRAND_CORNERS).nullable().default(null),
  /** In their own words: buttons, tone of voice, what never to do. */
  rules: z.string().trim().max(1500).default(''),
});
export type Brand = z.infer<typeof brandSchema>;

export const brandIsEmpty = (b: Brand | null): boolean =>
  !b || (!b.colors.length && !b.font && !b.corners && !b.rules);

export const STUDY_MAX = 8_000;
export const studyStartSchema = z.object({ ai: aiChoiceSchema.optional() });
export const studySchema = z.object({ text: z.string().trim().max(STUDY_MAX) });

/** What Worklyn knows about a project beyond its files. */
export const projectKnowledgeSchema = z.object({
  look: projectLookSchema,
  brand: brandSchema.nullable(),
  study: z
    .object({
      text: z.string(),
      at: z.string(),
      /** Commits on the default branch since it was written; null = not known. */
      behind: z.number().nullable(),
    })
    .nullable(),
  /** The chat that is reading the project now, or read it last. */
  reading: z
    .object({ conversationId: z.string(), busy: z.boolean(), error: z.string().nullable() })
    .nullable(),
});
export type ProjectKnowledge = z.infer<typeof projectKnowledgeSchema>;
