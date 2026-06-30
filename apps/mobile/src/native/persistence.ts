import * as RNFS from '@dr.pogodin/react-native-fs';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Keychain from 'react-native-keychain';

import { createKeyValueTokenStore, type TokenStore } from '../auth/token-store';
import { createAsyncStorageStore } from '../lib/offline/async-storage-store';
import { type FileSystemPort, makeRnfsFileSystem, type RnfsLike } from '../lib/offline/file-system';
import { createKeychainKeyValueStore, type KeychainLike } from '../lib/offline/keychain-store';
import type { KeyValueStore } from '../offline/store';

/**
 * Native-backed persistence (slice 209). This is the ONLY module that imports the device packages
 * (`react-native-keychain`, `@react-native-async-storage/async-storage`, `@dr.pogodin/react-native-fs`
 * — the maintained, New-Architecture-ready RNFS fork), so every test stays pure (Vitest never loads
 * this file). The adapter LOGIC is tested via the in-lib DI factories + fakes; this wires the real
 * modules through those same ports.
 *
 * NOT runtime-verified — requires `cd ios && pod install` (autolinking) and a device/simulator run.
 */
export interface NativePersistence {
  /** Keychain-backed session (encrypted at rest; survives restart). */
  tokenStore: TokenStore;
  /** AsyncStorage-backed offline completion queue + download index. */
  offlineStore: KeyValueStore;
  /** RNFS-backed downloaded media. */
  fileSystem: FileSystemPort;
}

// Explicit adapters so signature variance in the native typings can't leak into the ports.
const keychain: KeychainLike = {
  setGenericPassword: (username, password, options) =>
    Keychain.setGenericPassword(username, password, options),
  getGenericPassword: (options) => Keychain.getGenericPassword(options),
  resetGenericPassword: (options) => Keychain.resetGenericPassword(options),
};

const rnfs: RnfsLike = {
  DocumentDirectoryPath: RNFS.DocumentDirectoryPath,
  mkdir: (path) => RNFS.mkdir(path),
  downloadFile: (options) => RNFS.downloadFile(options),
  readFile: (path, encoding) => RNFS.readFile(path, encoding),
  unlink: (path) => RNFS.unlink(path),
  exists: (path) => RNFS.exists(path),
  readDir: (path) => RNFS.readDir(path),
};

export function createNativePersistence(): NativePersistence {
  return {
    tokenStore: createKeyValueTokenStore(createKeychainKeyValueStore(keychain)),
    offlineStore: createAsyncStorageStore(AsyncStorage),
    fileSystem: makeRnfsFileSystem(rnfs),
  };
}
