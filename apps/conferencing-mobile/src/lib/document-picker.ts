/**
 * Mockable document-picker boundary for the mobile client (feature 010, US1).
 *
 * Picking a file from the device is a NATIVE-runtime concern (the production
 * transport is a native module such as `react-native-document-picker` / a
 * platform file provider) that cannot run on this Windows JS host (no device,
 * no native modules). So ALL file selection lives behind this seam — the RN
 * analogue of how apps/web reads bytes from a browser `<input type=file>` /
 * `File` object:
 *
 *  - the default `pickDocument` factory returns `null` (no picker on this host),
 *    so the upload screen renders and is testable without a native module;
 *  - tests inject a fake picker through this module's export to drive the
 *    declare → authorize → PUT → finalize path without a real file system.
 *
 * The screens/hooks (declare metadata, authorize, PUT bytes, finalize) are real
 * and exercised in jest; the native picker is wired on a capable host/CI later
 * without touching the screens.
 */

/** A picked document's metadata + raw bytes (the only things the upload needs). */
export interface PickedDocument {
  /** The user-facing file name (the upload's declared display name). */
  name: string;
  /** The MIME type the platform reported (the declared type). */
  mimeType: string;
  /** The byte length (the declared size — re-checked server-side). */
  size: number;
  /** The raw bytes to PUT to the signed upload URL. */
  bytes: ArrayBuffer;
}

/**
 * Open the platform document picker and resolve the chosen document, or `null`
 * when the user cancels OR when there is no native picker in this environment
 * (the default on this Windows JS host). A capable-host implementation replaces
 * this whole function with a native-module call behind the same signature.
 */
export async function pickDocument(): Promise<PickedDocument | null> {
  // No native document picker on this host — the screen handles the null result
  // (it shows the "picker unavailable here" affordance). Wired natively later.
  return Promise.resolve(null);
}
