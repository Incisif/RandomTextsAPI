export interface SessionStats {
  totalChars: number;
  correctChars: number;
  timeInSecond: number;
  wpm: number;
  accuracy: number;
  date: string;
  level?: string;
  textTitle?: string;
}

const LEVELS = ["easy", "medium", "hard"];
const MAX_TITLE_LENGTH = 500;
const MAX_DATE_LENGTH = 40;

const isPositiveNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

/**
 * Validates the stats of one typing session sent by a client.
 * Returns only the known fields, or null when the content is invalid.
 */
export const parseSessionStats = (input: unknown): SessionStats | null => {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return null;
  }
  const {
    totalChars,
    correctChars,
    timeInSecond,
    wpm,
    accuracy,
    date,
    level,
    textTitle,
  } = input as Record<string, unknown>;

  if (
    !isPositiveNumber(totalChars) ||
    !isPositiveNumber(correctChars) ||
    !isPositiveNumber(timeInSecond) ||
    !isPositiveNumber(wpm) ||
    !isPositiveNumber(accuracy) ||
    correctChars > totalChars ||
    accuracy > 100
  ) {
    return null;
  }
  if (
    typeof date !== "string" ||
    date.length > MAX_DATE_LENGTH ||
    Number.isNaN(Date.parse(date))
  ) {
    return null;
  }

  const stats: SessionStats = {
    totalChars,
    correctChars,
    timeInSecond,
    wpm,
    accuracy,
    date,
  };
  // Firestore rejects undefined values: optional fields are only set if present.
  if (level !== undefined && level !== null) {
    if (typeof level !== "string" || !LEVELS.includes(level)) return null;
    stats.level = level;
  }
  if (textTitle !== undefined && textTitle !== null) {
    if (typeof textTitle !== "string" || textTitle.length > MAX_TITLE_LENGTH) {
      return null;
    }
    stats.textTitle = textTitle;
  }
  return stats;
};
