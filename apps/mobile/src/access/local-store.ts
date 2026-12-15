export interface LocalStore {
  read(key: string): Promise<string | undefined>;
  write(key: string, value: string): Promise<void>;
}
