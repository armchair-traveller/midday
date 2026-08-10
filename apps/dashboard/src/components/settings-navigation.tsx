"use client";

import { useRuntimeCapabilities } from "@/hooks/use-runtime-capabilities";
import { getSettingsNavigationItems } from "@/utils/runtime-ui";
import { SecondaryMenu } from "./secondary-menu";

export function SettingsNavigation() {
  const { capabilities } = useRuntimeCapabilities();

  return <SecondaryMenu items={getSettingsNavigationItems(capabilities)} />;
}
