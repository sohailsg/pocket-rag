import {NativeModules} from 'react-native';

export type ModelFile = {name: string; path: string; bytes: number};

const native = () => NativeModules.ModelFiles as {
  list(): Promise<ModelFile[]>;
  importModel(uri: string, destName: string): Promise<number>;
  delete(name: string): Promise<boolean>;
};

export const listModelFiles = (): Promise<ModelFile[]> => native().list();
export const importModelFile = (uri: string, destName: string): Promise<number> => native().importModel(uri, destName);
export const deleteModelFile = (name: string): Promise<boolean> => native().delete(name);
