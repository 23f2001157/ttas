/**
 * Day/period structure. Audit baseline: Monday–Friday, eight periods indexed 0–7.
 * The C++ source is authoritative — update here if the scheduler model changes.
 * Period times are display placeholders; VERIFY against the real institution schedule.
 */
export const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"] as const;
export const PERIOD_COUNT = 8;
export const PERIOD_LABELS = ["08:30", "09:25", "10:20", "11:30", "12:25", "14:00", "14:55", "15:50"];
