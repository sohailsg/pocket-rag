import {NativeModules} from 'react-native';

export type ModelFile = {name: string; path: string; bytes: number};

const native = () => NativeModules.ModelFiles as {
  list(): Promise<ModelFile[]>;
  importModel(uri: string, destName: string): Promise<number>;
  delete(name: string): Promise<boolean>;
  adoptPushed(): Promise<string[]>;
  download(id: string, url: string, sha256: string, destName: string, expectedBytes: number): Promise<number>;
  cancelDownload(id: string): Promise<boolean>;
};

export const listModelFiles = (): Promise<ModelFile[]> => native().list();
export const importModelFile = (uri: string, destName: string): Promise<number> => native().importModel(uri, destName);
export const deleteModelFile = (name: string): Promise<boolean> => native().delete(name);
/** Moves models pushed with adb into <external app dir>/models/ into the app (release-build test setup). */
export const adoptPushedModels = (): Promise<string[]> => native().adoptPushed?.() ?? Promise.resolve([]);
/** Download a model file into the app (resumable, SHA-256 checked). Progress arrives as "ModelDownload" device events. */
export const downloadModelFile = (id: string, url: string, sha256: string, destName: string, bytes: number): Promise<number> =>
  native().download(id, url, sha256, destName, bytes);
export const cancelModelDownload = (id: string): Promise<boolean> => native().cancelDownload(id);
