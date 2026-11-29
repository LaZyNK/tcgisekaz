import { serviceClient } from "./supabase.ts";

/** Public URL of a file in a public Storage bucket. */
export function publicUrl(bucket: string, path: string): string {
  const base = Deno.env.get("SUPABASE_URL");
  if (!base) throw new Error("SUPABASE_URL is not set");
  return `${base}/storage/v1/object/public/${bucket}/${path}`;
}

export interface StoredFile {
  size: number;
  contentType: string;
}

/**
 * What the function asks of Storage. It never carries the files: the browser uploads them itself, with a signed URL the
 * function hands out, and the function only checks afterwards that they are there.
 */
export interface StorageGateway {
  /** A token that lets the browser upload one new file at `path` (a signed upload cannot overwrite an existing file). */
  signUpload(bucket: string, path: string): Promise<string>;
  /** The size and type of a stored file, or null when there is none at `path`. */
  describe(bucket: string, path: string): Promise<StoredFile | null>;
}

const supabaseStorage: StorageGateway = {
  async signUpload(bucket, path) {
    const { data, error } = await serviceClient().storage.from(bucket).createSignedUploadUrl(path);
    if (error) throw new Error(`cannot sign an upload to ${bucket}/${path}: ${error.message}`);
    return data.token;
  },
  async describe(bucket, path) {
    const { data, error } = await serviceClient().storage.from(bucket).info(path);
    if (error) {
      if (isMissing(error)) return null;
      throw new Error(`cannot read ${bucket}/${path}: ${error.message}`);
    }
    return { size: data.size ?? 0, contentType: data.contentType ?? "" };
  },
};

/**
 * What Storage says for a file that is not there: `NoSuchKey` (its HTTP status is 400, its `statusCode` field says 404).
 * A missing bucket says `NoSuchBucket` and stays an error: that is a configuration problem, not an absent file.
 */
const isMissing = (error: unknown): boolean => (error as { code?: string }).code === "NoSuchKey";

let gateway: StorageGateway = supabaseStorage;
export const signUpload: StorageGateway["signUpload"] = (bucket, path) => gateway.signUpload(bucket, path);
export const describeFile: StorageGateway["describe"] = (bucket, path) => gateway.describe(bucket, path);
/** Swaps the gateway (the tests have no Storage). */
export function useStorage(replacement: StorageGateway): void {
  gateway = replacement;
}
