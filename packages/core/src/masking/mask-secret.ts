const SECRET_KEY_PATTERN =
  /(api[-_]?key|access[-_ ]?key|client[-_]?secret|private[-_]?key|authorization|auth[-_]?code|password|passwd|secret|token)/i;

const GENERIC_MASK = "****";
const VISIBLE_HEAD_LENGTH = 3;
const VISIBLE_TAIL_LENGTH = 4;
const MIN_PARTIAL_MASK_LENGTH = VISIBLE_HEAD_LENGTH + VISIBLE_TAIL_LENGTH + 2;

export function maskSecret(key: string, text: string): string {
  if (!SECRET_KEY_PATTERN.test(key)) {
    return text;
  }

  if (text.length < MIN_PARTIAL_MASK_LENGTH) {
    return GENERIC_MASK;
  }

  return `${text.slice(0, VISIBLE_HEAD_LENGTH)}${GENERIC_MASK}${text.slice(
    -VISIBLE_TAIL_LENGTH,
  )}`;
}
