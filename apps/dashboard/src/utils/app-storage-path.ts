import { validateStoragePath } from "@midday/utils/storage-path";

export type AppAssetDirectory = "logos" | "screenshots";

export function buildAppAssetStoragePath(
  teamId: string,
  directory: AppAssetDirectory,
  filename: string,
) {
  return validateStoragePath([teamId, directory, filename], teamId);
}
