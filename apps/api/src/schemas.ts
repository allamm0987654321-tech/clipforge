import { z } from 'zod';

export const SilenceOptionsSchema = z.object({
  noiseThresholdDb: z.number().min(-80).max(-5).optional(),
  minSilenceDurationSec: z.number().min(0.1).max(30).optional(),
  paddingSec: z.number().min(0).max(2).optional(),
  minKeepSegmentSec: z.number().min(0.05).max(10).optional(),
  preserveSilenceIds: z.array(z.string()).optional(),
});

export const ChapterSchema = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1).max(120),
    start: z.number().min(0),
    end: z.number().min(0),
  })
  .refine((c) => c.end > c.start, {
    message: 'Chapter end must be greater than start',
  });

export const UpdateChaptersSchema = z.object({
  chapters: z.array(ChapterSchema),
});

export const SubtitleCueSchema = z
  .object({
    id: z.string().min(1),
    index: z.number().int().min(1),
    start: z.number().min(0),
    end: z.number().min(0),
    text: z.string().min(1),
  })
  .refine((c) => c.end > c.start, {
    message: 'Subtitle cue end must be greater than start',
  });

export const UpdateSubtitlesSchema = z.union([
  z.object({
    cues: z.array(SubtitleCueSchema),
  }),
  z.object({
    rawContent: z.string(),
    format: z.enum(['srt', 'vtt']).optional(),
  }),
]);

export const CreateJobSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('trim-silence'),
    mediaId: z.string().min(1),
    options: SilenceOptionsSchema.extend({
      alsoShiftSubtitles: z.boolean().optional(),
    }).optional(),
  }),
  z.object({
    type: z.literal('extract-clips'),
    mediaId: z.string().min(1),
    options: z.object({
      chapters: z.array(ChapterSchema).min(1).max(50),
      aspectRatio: z.enum(['original', '16:9', '9:16', '1:1']).optional(),
      cropMode: z.enum(['crop', 'blur-pad']).optional(),
    }),
  }),
  z.object({
    type: z.literal('burn-subtitles'),
    mediaId: z.string().min(1),
    options: z
      .object({
        fontSize: z.number().int().min(10).max(72).optional(),
        cues: z.array(SubtitleCueSchema).optional(),
      })
      .optional(),
  }),
]);

export const ListJobsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(['QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED']).optional(),
  mediaId: z.string().optional(),
});

export type CreateJobInput = z.infer<typeof CreateJobSchema>;
