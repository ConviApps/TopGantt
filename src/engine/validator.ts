import { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import { dateToDayIndex, isValidCalendarDate } from "./dateMath.ts";
import type { TopGanttProject } from "./types.ts";

export interface ValidationIssue {
  path: string;
  message: string;
}

export interface ValidationResult {
  valid: boolean;
  data?: TopGanttProject;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
}

const HEX_COLOR_RE = /^#([0-9A-Fa-f]{3}|[0-9A-Fa-f]{6})$/;
const SAFE_DATA_IMAGE_RE = /^data:image\/(webp|png|jpeg);base64,[A-Za-z0-9+/=]+$/i;
const EXTERNAL_URL_RE = /^https?:\/\//i;
const UNSAFE_SCHEME_RE = /^(javascript|vbscript|data):/i;

/**
 * Expands 3-digit `#RGB` hex strings to 6-digit `#RRGGBB` so CSS alpha suffixes
 * (e.g. `${color}CC`) and renderers always receive valid 6-digit hex colors.
 */
export function normalizeHexColor(color: string): string {
  const trimmed = color.trim();
  if (/^#[0-9A-Fa-f]{3}$/.test(trimmed)) {
    const r = trimmed[1];
    const g = trimmed[2];
    const b = trimmed[3];
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return trimmed;
}

const hexColorSchema = z
  .string()
  .regex(HEX_COLOR_RE, "Color must be a hex string like #RGB or #RRGGBB.");

const calendarDateSchema = z
  .string()
  .refine(isValidCalendarDate, (val) => ({
    message: `Invalid calendar date "${val}". Expected a valid YYYY-MM-DD date.`,
  }));

const imageSourceSchema = z
  .string()
  .trim()
  .min(1, "Image reference cannot be empty when specified (use null instead).")
  .superRefine((val, ctx) => {
    if (EXTERNAL_URL_RE.test(val)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          "External http/https image URLs are not allowed for offline and export safety. Provide a local filename or a Base64 WebP/PNG/JPEG Data URL.",
      });
      return;
    }
    if (val.toLowerCase().startsWith("data:")) {
      if (!SAFE_DATA_IMAGE_RE.test(val)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            "Unsupported data URL. Only base64-encoded image/webp, image/png, or image/jpeg data URLs are allowed.",
        });
      }
      return;
    }
    if (UNSAFE_SCHEME_RE.test(val)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Unsupported URI scheme in image reference.",
      });
    }
  });

const projectMetadataSchema = z
  .object({
    id: z.string().trim().min(1, "Project id is required."),
    title: z.string().trim().min(1, "Project title is required."),
    subtitle: z.string().optional(),
    logo: imageSourceSchema.nullable().optional(),
    defaultZoom: z.enum(["day", "week", "month", "quarter"]).optional(),
  })
  .passthrough();

const projectSettingsSchema = z
  .object({
    workdays: z
      .array(
        z
          .number()
          .int("Workday entries must be integers from 0 (Sun) to 6 (Sat).")
          .min(0, "Workday entries must be between 0 and 6.")
          .max(6, "Workday entries must be between 0 and 6."),
      )
      .optional(),
    showWeekends: z.boolean().optional(),
    showTodayLine: z.boolean().optional(),
    todayDate: calendarDateSchema.optional(),
    showProgress: z.boolean().optional(),
    showAvatars: z.boolean().optional(),
    showDependencies: z.boolean().optional(),
    showGroupRollups: z.boolean().optional(),
  })
  .passthrough();

const memberSchema = z
  .object({
    id: z.string().trim().min(1, "Member id is required."),
    name: z.string().trim().min(1, "Member name is required."),
    role: z.string().optional(),
    avatar: imageSourceSchema.nullable().optional(),
    color: hexColorSchema.optional(),
  })
  .passthrough();

const groupSchema = z
  .object({
    id: z.string().trim().min(1, "Group id is required."),
    name: z.string().trim().min(1, "Group name is required."),
    color: hexColorSchema.optional(),
    collapsed: z.boolean().optional(),
  })
  .passthrough();

const dependencySchema = z
  .object({
    targetId: z.string().trim().min(1, "Dependency targetId is required."),
    type: z.enum(["FS", "SS", "FF", "SF"]).optional(),
  })
  .passthrough();

const taskSchema = z
  .object({
    id: z.string().trim().min(1, "Task id is required."),
    groupId: z.string().trim().min(1, "Task groupId is required."),
    parentId: z
      .string()
      .trim()
      .min(1, "Task parentId cannot be an empty string (use null instead).")
      .nullable()
      .optional(),
    name: z.string().trim().min(1, "Task name is required."),
    type: z.enum(["task", "milestone"]).optional(),
    startDate: calendarDateSchema,
    endDate: calendarDateSchema.optional(),
    progress: z
      .number()
      .finite("Progress must be a finite number.")
      .min(0, "Progress must be between 0 and 100.")
      .max(100, "Progress must be between 0 and 100.")
      .optional(),
    color: hexColorSchema.optional(),
    assigneeIds: z.array(z.string().trim().min(1)).optional(),
    dependencies: z.array(dependencySchema).optional(),
    tags: z
      .array(
        z.string().trim().min(1, "Tags cannot be empty or whitespace-only."),
      )
      .optional(),
    notes: z.string().optional(),
  })
  .passthrough()
  .superRefine((task, ctx) => {
    const taskType = task.type ?? "task";
    if (taskType === "task" && task.endDate === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["endDate"],
        message: 'End date is required for tasks of type "task".',
      });
      return;
    }

    if (task.endDate !== undefined) {
      const startIdx = dateToDayIndex(task.startDate);
      const endIdx = dateToDayIndex(task.endDate);
      if (endIdx < startIdx) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["endDate"],
          message: `End date (${task.endDate}) cannot be earlier than startDate (${task.startDate}).`,
        });
      }
    }
  });

export const topGanttProjectSchema = z
  .object({
    schemaVersion: z.literal("1.0", {
      errorMap: () => ({
        message: 'schemaVersion must be "1.0".',
      }),
    }),
    project: projectMetadataSchema,
    settings: projectSettingsSchema.optional(),
    members: z.array(memberSchema).optional(),
    groups: z.array(groupSchema),
    tasks: z.array(taskSchema),
  })
  .passthrough();

/**
 * Generates a standard JSON Schema representation of the TopGantt `schemaVersion: "1.0"` contract.
 */
export function getProjectJsonSchema(): Record<string, unknown> {
  return zodToJsonSchema(topGanttProjectSchema, {
    name: "TopGanttProject",
    $refStrategy: "none",
  }) as Record<string, unknown>;
}

/**
 * Formats a Zod path array into a human-readable dot/bracket path,
 * e.g. `["tasks", 4, "endDate"]` -> `"tasks[4].endDate"`.
 */
export function formatFieldPath(path: ReadonlyArray<string | number>): string {
  if (path.length === 0) {
    return "(root)";
  }

  let out = "";
  for (const segment of path) {
    if (typeof segment === "number") {
      out += `[${segment}]`;
    } else if (out.length === 0) {
      out = segment;
    } else {
      out += `.${segment}`;
    }
  }
  return out;
}

/**
 * Formats a validation issue into `"path: message"`.
 */
export function formatValidationIssue(issue: ValidationIssue): string {
  return `${issue.path}: ${issue.message}`;
}

/**
 * Detects directed cycles using 3-color DFS (`0 = unvisited`, `1 = visiting`, `2 = visited`).
 * Returns cycle paths as arrays of node IDs `[start, ..., start]`.
 */
function detectCycles(
  nodes: readonly string[],
  getNeighbors: (nodeId: string) => readonly string[],
): string[][] {
  const state = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];
  const stackPos = new Map<string, number>();
  const cycles: string[][] = [];
  const seenSignatures = new Set<string>();

  for (const node of nodes) {
    state.set(node, 0);
  }

  function dfs(current: string): void {
    state.set(current, 1);
    stackPos.set(current, stack.length);
    stack.push(current);

    for (const next of getNeighbors(current)) {
      if (next === current) {
        continue; // Self-loops are reported separately with exact field paths.
      }
      const nextState = state.get(next);
      if (nextState === 1) {
        const startIdx = stackPos.get(next)!;
        const cycleCore = stack.slice(startIdx);
        const signature = [...cycleCore].sort().join("\0");
        if (!seenSignatures.has(signature)) {
          seenSignatures.add(signature);
          cycles.push([...cycleCore, next]);
        }
      } else if (nextState === 0) {
        dfs(next);
      }
    }

    stack.pop();
    stackPos.delete(current);
    state.set(current, 2);
  }

  for (const node of nodes) {
    if (state.get(node) === 0) {
      dfs(node);
    }
  }

  return cycles;
}

/**
 * Validates a parsed unknown payload against the TopGantt `schemaVersion: "1.0"` contract,
 * uniqueness constraints, referential integrity, and acyclic dependency/parent graphs.
 */
export function validateProject(input: unknown): ValidationResult {
  const parsed = topGanttProjectSchema.safeParse(input);
  if (!parsed.success) {
    const errors: ValidationIssue[] = parsed.error.issues.map((issue) => ({
      path: formatFieldPath(issue.path),
      message: issue.message,
    }));
    return { valid: false, errors, warnings: [] };
  }

  const project: TopGanttProject = {
    ...parsed.data,
    members: parsed.data.members?.map((m) =>
      m.color ? { ...m, color: normalizeHexColor(m.color) } : m,
    ),
    groups: parsed.data.groups.map((g) =>
      g.color ? { ...g, color: normalizeHexColor(g.color) } : g,
    ),
    tasks: parsed.data.tasks.map((t) => {
      const normalizedColor = t.color ? normalizeHexColor(t.color) : t.color;
      const dedupedAssignees = t.assigneeIds
        ? Array.from(new Set(t.assigneeIds))
        : undefined;
      return {
        ...t,
        ...(t.color !== undefined ? { color: normalizedColor } : {}),
        ...(t.assigneeIds !== undefined
          ? { assigneeIds: dedupedAssignees }
          : {}),
      };
    }),
  };
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];

  // 1. Uniqueness checks: members, groups, tasks
  const memberIds = new Set<string>();
  const members = project.members ?? [];
  members.forEach((member, idx) => {
    if (memberIds.has(member.id)) {
      errors.push({
        path: `members[${idx}].id`,
        message: `Duplicate member id "${member.id}".`,
      });
    } else {
      memberIds.add(member.id);
    }
  });

  const groupIds = new Set<string>();
  project.groups.forEach((group, idx) => {
    if (groupIds.has(group.id)) {
      errors.push({
        path: `groups[${idx}].id`,
        message: `Duplicate group id "${group.id}".`,
      });
    } else {
      groupIds.add(group.id);
    }
  });

  const taskById = new Map<string, TopGanttProject["tasks"][number]>();
  const taskIndexById = new Map<string, number>();
  project.tasks.forEach((task, idx) => {
    if (taskById.has(task.id)) {
      errors.push({
        path: `tasks[${idx}].id`,
        message: `Duplicate task id "${task.id}".`,
      });
    } else {
      taskById.set(task.id, task);
      taskIndexById.set(task.id, idx);
    }
  });

  // 2. Referential integrity checks
  project.tasks.forEach((task, idx) => {
    if (!groupIds.has(task.groupId)) {
      errors.push({
        path: `tasks[${idx}].groupId`,
        message: `Referenced group "${task.groupId}" does not exist in groups.`,
      });
    }

    if (task.parentId !== undefined && task.parentId !== null) {
      if (task.parentId === task.id) {
        errors.push({
          path: `tasks[${idx}].parentId`,
          message: `Task "${task.id}" cannot reference itself as parentId.`,
        });
      } else {
        const parentTask = taskById.get(task.parentId);
        if (!parentTask) {
          errors.push({
            path: `tasks[${idx}].parentId`,
            message: `Referenced parent task "${task.parentId}" does not exist in tasks.`,
          });
        } else if (parentTask.groupId !== task.groupId) {
          warnings.push({
            path: `tasks[${idx}].parentId`,
            message: `Subtask "${task.id}" belongs to group "${task.groupId}", which differs from parent "${parentTask.id}" group "${parentTask.groupId}".`,
          });
        }
      }
    }

    const seenAssignees = new Set<string>();
    (parsed.data.tasks[idx].assigneeIds ?? []).forEach((assigneeId, aIdx) => {
      if (seenAssignees.has(assigneeId)) {
        warnings.push({
          path: `tasks[${idx}].assigneeIds[${aIdx}]`,
          message: `Duplicate assignee "${assigneeId}" was deduplicated.`,
        });
        return;
      }
      seenAssignees.add(assigneeId);
      if (!memberIds.has(assigneeId)) {
        warnings.push({
          path: `tasks[${idx}].assigneeIds[${aIdx}]`,
          message: `Referenced member "${assigneeId}" does not exist in members.`,
        });
      }
    });

    (task.dependencies ?? []).forEach((dep, dIdx) => {
      if (dep.targetId === task.id) {
        errors.push({
          path: `tasks[${idx}].dependencies[${dIdx}].targetId`,
          message: `Task "${task.id}" cannot depend on itself.`,
        });
      } else if (!taskById.has(dep.targetId)) {
        errors.push({
          path: `tasks[${idx}].dependencies[${dIdx}].targetId`,
          message: `Referenced dependency target "${dep.targetId}" does not exist in tasks.`,
        });
      }
    });
  });

  // 3. DFS cycle detection over dependencies and parentId hierarchy
  const orderedTaskIds = Array.from(taskById.keys());

  const dependencyCycles = detectCycles(orderedTaskIds, (taskId) => {
    const task = taskById.get(taskId);
    if (!task?.dependencies) {
      return [];
    }
    return task.dependencies
      .map((dep) => dep.targetId)
      .filter((targetId) => taskById.has(targetId));
  });

  for (const cycle of dependencyCycles) {
    const rootIdx = taskIndexById.get(cycle[0]) ?? 0;
    errors.push({
      path: `tasks[${rootIdx}].dependencies`,
      message: `Circular dependency detected: ${cycle.join(" -> ")}.`,
    });
  }

  const parentCycles = detectCycles(orderedTaskIds, (taskId) => {
    const task = taskById.get(taskId);
    if (!task?.parentId || !taskById.has(task.parentId)) {
      return [];
    }
    return [task.parentId];
  });

  for (const cycle of parentCycles) {
    const rootIdx = taskIndexById.get(cycle[0]) ?? 0;
    errors.push({
      path: `tasks[${rootIdx}].parentId`,
      message: `Circular parentId hierarchy detected: ${cycle.join(" -> ")}.`,
    });
  }

  if (errors.length > 0) {
    return { valid: false, errors, warnings };
  }

  return {
    valid: true,
    data: project,
    errors: [],
    warnings,
  };
}

/**
 * Parses raw JSON text and runs full TopGantt project validation.
 */
export function validateProjectJson(rawJson: string): ValidationResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Unable to parse JSON.";
    return {
      valid: false,
      errors: [
        {
          path: "(root)",
          message: `Invalid JSON syntax: ${message}`,
        },
      ],
      warnings: [],
    };
  }

  return validateProject(parsed);
}
