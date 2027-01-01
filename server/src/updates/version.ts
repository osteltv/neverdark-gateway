/**
 * Version comparison for the update system.
 *
 * Versions in this project are semantic (`MAJOR.MINOR.PATCH`, optionally with a
 * prerelease suffix). The update check must never advertise a version that is
 * not actually newer, so the comparison is explicit here instead of a string
 * comparison or a dependency.
 */

export interface ParsedVersion {
  major: number;
  minor: number;
  patch: number;
  /** Prerelease identifiers, e.g. `beta.2` → ['beta', '2']. Empty for a release. */
  prerelease: string[];
}

const VERSION_PATTERN = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

/** Parses a version, or returns null when the string is not a version at all. */
export function parseVersion(input: string): ParsedVersion | null {
  if (typeof input !== 'string') return null;
  const match = VERSION_PATTERN.exec(input.trim());
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split('.') : [],
  };
}

/** True when `input` is a version this module can compare. */
export function isValidVersion(input: unknown): input is string {
  return typeof input === 'string' && parseVersion(input) !== null;
}

function comparePrerelease(left: string[], right: string[]): number {
  // A release outranks any prerelease of the same major.minor.patch.
  if (left.length === 0 && right.length === 0) return 0;
  if (left.length === 0) return 1;
  if (right.length === 0) return -1;
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const a = left[index];
    const b = right[index];
    if (a === undefined) return -1;
    if (b === undefined) return 1;
    const aNumeric = /^\d+$/.test(a);
    const bNumeric = /^\d+$/.test(b);
    if (aNumeric && bNumeric) {
      const difference = Number(a) - Number(b);
      if (difference !== 0) return difference < 0 ? -1 : 1;
      continue;
    }
    // Numeric identifiers always sort below alphanumeric ones.
    if (aNumeric !== bNumeric) return aNumeric ? -1 : 1;
    if (a !== b) return a < b ? -1 : 1;
  }
  return 0;
}

/**
 * Compares two versions: negative when `left` is older, 0 when equal, positive
 * when `left` is newer. Throws on a string that is not a version, so a malformed
 * manifest fails loudly instead of being treated as "current".
 */
export function compareVersions(left: string, right: string): number {
  const a = parseVersion(left);
  const b = parseVersion(right);
  if (!a || !b) throw new Error(`Cannot compare versions "${left}" and "${right}".`);
  for (const key of ['major', 'minor', 'patch'] as const) {
    if (a[key] !== b[key]) return a[key] < b[key] ? -1 : 1;
  }
  return comparePrerelease(a.prerelease, b.prerelease);
}

/** True when `candidate` is strictly newer than `installed`. */
export function isNewerVersion(candidate: string, installed: string): boolean {
  return compareVersions(candidate, installed) > 0;
}

/** True when `candidate` is `minimum` or newer. */
export function isAtLeastVersion(candidate: string, minimum: string): boolean {
  return compareVersions(candidate, minimum) >= 0;
}
