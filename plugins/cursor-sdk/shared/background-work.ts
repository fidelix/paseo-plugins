import { defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

const job = z.object({
  id: z.string(),
  title: z.string(),
  cwd: z.string().optional(),
});

export const cursorBackgroundWork = defineSubscription({
  name: "cursor.background-work",
  input: z.object({}),
  event: z.array(z.object({
    agentId: z.string(),
    workspaceId: z.string(),
    jobs: z.array(job),
  })),
});

export type CursorBackgroundJob = z.infer<typeof job>;
export type CursorBackgroundWork = z.output<typeof cursorBackgroundWork.event>;
