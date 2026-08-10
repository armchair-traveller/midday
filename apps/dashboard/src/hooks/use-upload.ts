import { createClient } from "@midday/supabase/client";
import { upload } from "@midday/supabase/storage";
import { validateStoragePath } from "@midday/utils/storage-path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { useState } from "react";

interface UploadParams {
  file: File;
  path: string[];
  bucket: string;
  upsert?: boolean;
}

interface UploadResult {
  url: string;
  path: string[];
}

export function useUpload() {
  const supabase: SupabaseClient = createClient();
  const [isLoading, setLoading] = useState<boolean>(false);

  const uploadFile = async ({
    file,
    path,
    bucket,
    upsert,
  }: UploadParams): Promise<UploadResult> => {
    setLoading(true);

    try {
      const validatedPath = validateStoragePath(path);
      const url = await upload(supabase, {
        path: validatedPath,
        file,
        bucket,
        upsert,
      });

      return {
        url,
        path: validatedPath,
      };
    } finally {
      setLoading(false);
    }
  };

  return {
    uploadFile,
    isLoading,
  };
}
