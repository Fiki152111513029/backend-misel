/**
 * Every setting an admin may change, with the value used until they do.
 *
 * A closed list rather than free-form keys: the UI has to know what to
 * offer, and an unknown key silently doing nothing is worse than being
 * rejected. Adding one here is all it takes — no migration.
 */
export const APP_SETTING_DEFAULTS = {
  /**
   * What a bin holding a rack is called on screen.
   *
   * RCS calls it "full" (nodeStatus 2), but on the floor that means an
   * empty rack is standing there ready to be collected — so the literal
   * translation reads as the opposite of what it means.
   */
  'bin.label.full': 'Rak Kosong Ready',
  /** A bin with no rack on it (nodeStatus 0, nothing recorded on it). */
  'bin.label.empty': 'Rak Kosong Belum Ready',
  /**
   * A bin an AMR has delivered finished goods to.
   *
   * RCS reports it as 0 like an empty one, so this label is the only thing
   * separating them on screen — see WarehouseBinContent in the schema.
   */
  'bin.label.finishGood': 'Finish Good Ready',
  /**
   * What each of the four line-status buttons says.
   *
   * One setting per button, not one per side: a floor that renames "RH"
   * to "TOW" on the request button may well want the running button left
   * alone, and tying the two together makes that impossible.
   *
   * The same words are used on the Checking Area board, prefixed with the
   * line's name — so "WRL23L" plus "SAAT INI RUNNING LH". Keeping one
   * label per button rather than one for the button and another for the
   * board means the two can never drift apart.
   *
   * Wording only. There are still exactly four buttons, they still map to
   * the four LineStatusKind values stored in the database, and the
   * blue/red colouring still follows the LH/RH in the kind — renaming one
   * changes no stored row and no task behaviour.
   */
  'line.label.runningLh': 'SAAT INI RUNNING LH',
  'line.label.runningRh': 'SAAT INI RUNNING RH',
  'line.label.changeLh': 'REQUEST GANTI LH',
  'line.label.changeRh': 'REQUEST GANTI RH',
} as const;

export type AppSettingKey = keyof typeof APP_SETTING_DEFAULTS;

export const APP_SETTING_KEYS = Object.keys(
  APP_SETTING_DEFAULTS,
) as AppSettingKey[];

export function isAppSettingKey(key: string): key is AppSettingKey {
  return key in APP_SETTING_DEFAULTS;
}
