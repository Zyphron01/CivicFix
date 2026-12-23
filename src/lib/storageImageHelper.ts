import { supabaseAdmin } from "@/lib/supabaseAdmin";

/**
 * Resolves a storage path in the private `civicfix-evidence` bucket to a 7-day signed URL.
 * Returns `undefined` when the input is empty or the object does not exist in storage
 * (never falls back to `getPublicUrl` on a private bucket).
 */
export async function resolveStorageImageUrl(pathOrUrl?: string | null): Promise<string | undefined> {
  if (!pathOrUrl || typeof pathOrUrl !== "string") return undefined;

  if (
    pathOrUrl.startsWith("http://") ||
    pathOrUrl.startsWith("https://") ||
    pathOrUrl.startsWith("data:") ||
    pathOrUrl.startsWith("blob:")
  ) {
    return pathOrUrl;
  }

  const cleanPath = pathOrUrl.replace(/^\/+/, "");
  if (!cleanPath || cleanPath.includes("..")) return undefined;

  try {
    const { data: signed, error } = await supabaseAdmin.storage
      .from("civicfix-evidence")
      .createSignedUrl(cleanPath, 60 * 60 * 24 * 7);

    if (!error && signed?.signedUrl) {
      return signed.signedUrl;
    }
  } catch (err) {
    console.warn(`[resolveStorageImageUrl] Signed URL generation failed for ${cleanPath}:`, err);
  }

  return undefined;
}
