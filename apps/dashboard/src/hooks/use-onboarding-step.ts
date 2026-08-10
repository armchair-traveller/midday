"use client";

import { parseAsString, useQueryState } from "nuqs";
import { useEffect } from "react";
import type { OnboardingStepKey } from "@/utils/runtime-ui";

type OnboardingStepOptions = {
  hasTeam: boolean;
  hasFullName: boolean;
  stepKeys: readonly OnboardingStepKey[];
};

function keyToIndex(
  key: string | null,
  stepKeys: readonly OnboardingStepKey[],
): number {
  if (!key) return -1;
  return stepKeys.indexOf(key as OnboardingStepKey);
}

export function useOnboardingStep(opts: OnboardingStepOptions) {
  const [stepKey, setStepKey] = useQueryState(
    "s",
    parseAsString.withOptions({ history: "push" }),
  );

  const minKey: OnboardingStepKey = !opts.hasFullName
    ? "set-name"
    : "create-team";

  const finalStep = opts.stepKeys.at(-1) ?? "create-team";
  const maxKey: OnboardingStepKey = !opts.hasFullName
    ? "set-name"
    : !opts.hasTeam
      ? "create-team"
      : finalStep;

  const minIndex = keyToIndex(minKey, opts.stepKeys);
  const maxIndex = keyToIndex(maxKey, opts.stepKeys);
  const requestedIndex = keyToIndex(stepKey, opts.stepKeys);

  const safeIndex =
    requestedIndex === -1
      ? minIndex
      : Math.max(minIndex, Math.min(requestedIndex, maxIndex));

  const safeKey = opts.stepKeys[safeIndex] as OnboardingStepKey;

  useEffect(() => {
    if (stepKey !== safeKey) {
      setStepKey(safeKey);
    }
  }, [stepKey, safeKey, setStepKey]);

  const step = safeIndex + 1;

  const nextStep = () => {
    if (safeIndex < opts.stepKeys.length - 1) {
      setStepKey(opts.stepKeys[safeIndex + 1] as string);
    }
  };

  const prevStep = () => {
    if (safeIndex > minIndex) {
      setStepKey(opts.stepKeys[safeIndex - 1] as string);
    }
  };

  return {
    step,
    stepKey: safeKey,
    nextStep,
    prevStep,
    totalSteps: opts.stepKeys.length,
  };
}
