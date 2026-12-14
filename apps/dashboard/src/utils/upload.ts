import { stripSpecialCharacters } from "@midday/utils";
import type { SupabaseClient } from "@supabase/supabase-js";
import * as tus from "tus-js-client";

type ResumableUploadParams = {
  file: File;
  path: string[];
  bucket: string;
  onProgress?: (bytesUploaded: number, bytesTotal: number) => void;
};

function resolveSupabaseResumableUploadEndpoint(
  supabaseUrl: string | undefined,
  supabaseId: string | undefined,
): string {
  const normalizedUrl = supabaseUrl?.trim();
  if (normalizedUrl) {
    const normalized = normalizedUrl.replace(/\/+$/, "");
    return `${normalized}/storage/v1/upload/resumable`;
  }

  const normalizedId = supabaseId?.trim();
  if (normalizedId) {
    return `https://${normalizedId}.supabase.co/storage/v1/upload/resumable`;
  }

  throw new Error(
    "Missing NEXT_PUBLIC_SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_ID) for resumable upload.",
  );
}

/**
 * Resolves the Supabase TUS resumable upload endpoint from
 * `NEXT_PUBLIC_SUPABASE_URL` (preferred) with fallback to
 * `NEXT_PUBLIC_SUPABASE_ID`.
 */
export function getSupabaseResumableUploadEndpoint(
  env?: Record<string, string | undefined>,
): string {
  if (env !== undefined) {
    return resolveSupabaseResumableUploadEndpoint(
      env.NEXT_PUBLIC_SUPABASE_URL,
      env.NEXT_PUBLIC_SUPABASE_ID,
    );
  }

  // Direct literal `process.env.NEXT_PUBLIC_*` reads are required so
  // Next.js / Turbopack statically inlines them into client bundles.
  return resolveSupabaseResumableUploadEndpoint(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ID,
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
  const endpoint = resolveSupabaseResumableUploadEndpoint(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ID,
  );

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
