/** Public URL of a file in a public Storage bucket. */
export function publicUrl(bucket: string, path: string): string {
  const base = Deno.env.get("SUPABASE_URL");
  if (!base) throw new Error("SUPABASE_URL is not set");
  return `${base}/storage/v1/object/public/${bucket}/${path}`;
}
