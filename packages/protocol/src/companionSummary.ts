import { z } from 'zod';
import { MAX_SUMMARY_LINE, MAX_SUMMARY_LINES } from './companions.ts';

/** A companion's latest job summary, shared by the phone and the computer. */
export const CompanionSummary = z.object({
  lines: z.array(z.string().trim().min(1).max(MAX_SUMMARY_LINE).regex(/^[^\r\n]+$/)).min(1).max(MAX_SUMMARY_LINES),
  at: z.number(),
});
