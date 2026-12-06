/**
 * Decide which already-validated local workspace snapshot to keep.
 * Invalid browser cache must never outrank a valid native recovery file merely
 * because safeParseWorkspace created a fresh empty default with a newer clock.
 */
export function shouldRestoreNativeSnapshot(
  browserCopyIsValid: boolean,
  browserLastSavedAt: string | null,
  nativeLastSavedAt: string | null,
): boolean {
  if (!browserCopyIsValid) return true;
  const browserStamp = browserLastSavedAt ? Date.parse(browserLastSavedAt) : Number.NaN;
  if (!Number.isFinite(browserStamp)) return true;
  const nativeStamp = nativeLastSavedAt ? Date.parse(nativeLastSavedAt) : Number.NaN;
  if (!Number.isFinite(nativeStamp)) return false;
  return nativeStamp > browserStamp;
}
