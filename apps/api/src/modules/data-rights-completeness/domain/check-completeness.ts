import type { PersonalDataExemption, PersonalDataStore, StoreKey } from './personal-data-stores';

/**
 * The pure result of cross-checking the manifest against the registry (037, FR-002/014).
 * - `covered`     — manifest stores with both a registered provider AND eraser.
 * - `uncovered`   — manifest stores missing a provider/eraser and not declared exempt (FAIL).
 * - `exempt`      — manifest stores removed from `uncovered` by a declared exemption.
 * - `orphanExemptions` — declared exemptions with no matching manifest entry (FAIL).
 * `ok` ⇔ nothing uncovered AND no orphan exemptions.
 */
export interface CompletenessReport {
  readonly covered: StoreKey[];
  readonly uncovered: StoreKey[];
  readonly exempt: StoreKey[];
  readonly orphanExemptions: StoreKey[];
  readonly ok: boolean;
}

/**
 * Fail-closed completeness gate. A manifest store is *covered* only when a provider AND an eraser are
 * registered for its `storeKey()`; otherwise it is *uncovered* unless an explicit exemption declares it.
 * An exemption whose key is not in the manifest is an *orphan* and fails the check (a stale exemption can
 * never silence a real gap). Pure — no IO; the live registry state is passed in by the caller.
 */
export const checkCompleteness = (
  manifest: ReadonlyArray<PersonalDataStore>,
  registeredProviderKeys: ReadonlyArray<StoreKey>,
  registeredEraserKeys: ReadonlyArray<StoreKey>,
  exemptions: ReadonlyArray<PersonalDataExemption>,
): CompletenessReport => {
  const providers = new Set(registeredProviderKeys);
  const erasers = new Set(registeredEraserKeys);
  const manifestKeys = new Set(manifest.map((s) => s.key));
  const exemptKeys = new Set(exemptions.map((e) => e.key));

  const covered: StoreKey[] = [];
  const uncovered: StoreKey[] = [];
  const exempt: StoreKey[] = [];

  for (const store of manifest) {
    const fullyRegistered = providers.has(store.key) && erasers.has(store.key);
    if (fullyRegistered) {
      covered.push(store.key);
    } else if (exemptKeys.has(store.key)) {
      exempt.push(store.key);
    } else {
      uncovered.push(store.key);
    }
  }

  // An exemption that does not name a real manifest store is an orphan — it cannot mask anything and
  // must be cleaned up, so the gate fails until it is removed.
  const orphanExemptions = exemptions.map((e) => e.key).filter((k) => !manifestKeys.has(k));

  const ok = uncovered.length === 0 && orphanExemptions.length === 0;
  return { covered, uncovered, exempt, orphanExemptions, ok };
};
