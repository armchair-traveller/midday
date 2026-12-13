import { stripSpecialCharacters } from "@midday/utils";
import type { SupabaseClient } from "@supabase/supabase-js";
import * as tus from "tus-js-client";

type ResumableUploadParams = {
  file: File;
  path: string[];
  bucket: string;
  onProgress?: (bytesUploaded: number, bytesTotal: number) => void;
};

/**
 * Resolves the Supabase TUS resumable upload endpoint from
 * `NEXT_PUBLIC_SUPABASE_URL` (preferred) with fallback to
 * `NEXT_PUBLIC_SUPABASE_ID`.
 */
export function getSupabaseResumableUploadEndpoint(
  env: Record<string, string | undefined> = process.env,
): string {
  const supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  if (supabaseUrl) {
    const normalized = supabaseUrl.replace(/\/+$/, "");
    return `${normalized}/storage/v1/upload/resumable`;
  }

  const supabaseId = env.NEXT_PUBLIC_SUPABASE_ID?.trim();
  if (supabaseId) {
    return `https://${supabaseId}.supabase.co/storage/v1/upload/resumable`;
  }

  throw new Error(
    "Missing NEXT_PUBLIC_SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_ID) for resumable upload.",
  );
}

export async function resumableUpload(
  client: SupabaseClient,
  { file, path, bucket, onProgress }: ResumableUploadParams,
) {
  const {
    data: { session },
  } = await client.auth.getSession();

  const filename = stripSpecialCharacters(file.name);

  const fullPath = decodeURIComponent([...path, filename].join("/"));
  const endpoint = getSupabaseResumableUploadEndpoint();

  return new Promise((resolve, reject) => {
    const upload = new tus.Upload(file, {
      endpoint,
      retryDelays: [0, 3000, 5000, 10000],
      headers: {
        authorization: `Bearer ${session?.access_token}`,
        "x-upsert": "true",
      },
      uploadDataDuringCreation: true,
      removeFingerprintOnSuccess: true,
      metadata: {
        bucketName: bucket,
        objectName: fullPath,
        contentType: file.type,
        cacheControl: "3600",
      },
      // NOTE: it must be set to 6MB (for now) do not change it
      chunkSize: 6 * 1024 * 1024,
      onError: (error) => {
        reject(error);
      },
      onProgress,
      onSuccess: () => {
        resolve({
          ...upload,
          filename,
        });
      },
    });

    return upload.findPreviousUploads().then((previousUploads) => {
      if (previousUploads.length) {
        // @ts-expect-error
        upload.resumeFromPreviousUpload(previousUploads[0]);
      }

      upload.start();
    });
  });
}
