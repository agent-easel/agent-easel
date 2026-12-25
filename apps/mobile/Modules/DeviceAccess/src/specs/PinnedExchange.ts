export type CredentialUse = "none" | "capture" | "attach";

export interface PinnedRequest {
  origin: string;
  fingerprint: string;
  method: string;
  path: string;
  headers: Record<string, string>;
  body?: string;
  credential: CredentialUse;
  storeOrigins?: string[];
  storeRecord?: string;
}

export interface PinnedResponse {
  status: number;
  body: string;
  etag?: string;
}

export interface PinnedBytesResponse {
  status: number;
  body: ArrayBuffer;
}

export interface PickedImage {
  name: string;
  mimeType: string;
  sha256: string;
  sizeBytes: number;
  data: ArrayBuffer;
}

export interface StoredConnection {
  origins: string[];
  fingerprint: string;
  record: string;
}
