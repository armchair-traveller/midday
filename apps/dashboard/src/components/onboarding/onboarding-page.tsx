"use client";

import { Icons } from "@midday/ui/icons";
import { SubmitButton } from "@midday/ui/submit-button";
import { AnimatePresence, motion } from "framer-motion";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useOnboardingStep } from "@/hooks/use-onboarding-step";
import { OnboardingUserMenu } from "./onboarding-user-menu";
import { CreateTeamStep } from "./steps/create-team-step";
import { SetNameStep } from "./steps/set-name-step";

type StepConfig = {
  key: string;
  animation: ReactNode;
  content: ReactNode;
  overlay?: boolean;
};

function DashboardImageAnimation() {
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.9 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.4, ease: "easeOut" }}
      className="flex items-center justify-center overflow-visible"
      style={{ width: "100%", height: "100%", transformOrigin: "center" }}
    >
      <Image
        src="/assets/overview-1-light.png"
        alt="Dashboard illustration"
        width={1200}
        height={900}
        className="h-auto w-full rounded-md border border-border shadow-sm dark:hidden"
        priority
      />
      <Image
        src="/assets/overview-1.png"
        alt="Dashboard illustration"
        width={1200}
        height={900}
        className="hidden h-auto w-full rounded-md border border-border shadow-sm dark:block"
        priority
      />
    </motion.div>
  );
}

function GradientOverlay() {
  return (
    <>
      <div
        className="absolute inset-0 pointer-events-none z-[15] dark:hidden"
        style={{
          background:
            "linear-gradient(to right, transparent 0%, transparent 50%, rgba(255, 255, 255, 0.2) 70%, rgba(255, 255, 255, 0.5) 85%, rgba(255, 255, 255, 0.8) 100%)",
        }}
      />
      <div
        className="absolute inset-0 pointer-events-none z-[15] hidden dark:block"
        style={{
          background:
            "linear-gradient(to right, transparent 0%, transparent 50%, rgba(8, 8, 8, 0.2) 70%, rgba(8, 8, 8, 0.5) 85%, rgba(8, 8, 8, 0.8) 100%)",
        }}
      />
    </>
  );
}

type Props = {
  defaultCurrencyPromise: Promise<string>;
  defaultCountryCodePromise: Promise<string>;
  hasOtherTeams: boolean;
  user: {
    id: string;
    fullName: string | null;
    avatarUrl: string | null;
    teamId: string | null;
  };
};

function ProgressBar({
  currentStep,
  totalSteps,
}: {
  currentStep: number;
  totalSteps: number;
}) {
  return (
    <div className="flex justify-center">
      <motion.div
        layoutId="progress-bar-container"
        transition={{ duration: 0.4, ease: "easeOut" }}
        className="w-32 h-1 bg-border overflow-hidden"
      >
        <motion.div
          layoutId="progress-bar-fill"
          initial={{ width: 0 }}
          animate={{
            width: `${(currentStep / totalSteps) * 100}%`,
          }}
          transition={{ duration: 0.4, ease: "easeOut" }}
          className="h-full bg-primary"
        />
      </motion.div>
    </div>
  );
}

export function OnboardingPage({
  defaultCurrencyPromise,
  defaultCountryCodePromise,
  hasOtherTeams,
  user,
}: Props) {
  const router = useRouter();
  const [hasTeam, setHasTeam] = useState(!!user.teamId);
  const [hasFullName, setHasFullName] = useState(!!user.fullName);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const { step, stepKey, nextStep, totalSteps } = useOnboardingStep({
    hasTeam,
    hasFullName,
  });

  const handleTeamCreated = useCallback(() => {
    setHasTeam(true);
    router.push("/");
  }, [router]);

  const handleNameSet = useCallback(() => {
    setHasFullName(true);
    if (hasTeam) {
      router.push("/");
      return;
    }
    nextStep();
  }, [hasTeam, nextStep, router]);

  const handleLoadingChange = useCallback((loading: boolean) => {
    setIsSubmitting(loading);
  }, []);

  const steps: StepConfig[] = useMemo(
    () => [
      {
        key: "set-name",
        animation: <DashboardImageAnimation />,
        content: (
          <SetNameStep
            userId={user.id}
            avatarUrl={user.avatarUrl}
            onComplete={handleNameSet}
            onLoadingChange={handleLoadingChange}
          />
        ),
        overlay: true,
      },
      {
        key: "create-team",
        animation: <DashboardImageAnimation />,
        content: (
          <CreateTeamStep
            defaultCurrencyPromise={defaultCurrencyPromise}
            defaultCountryCodePromise={defaultCountryCodePromise}
            onComplete={handleTeamCreated}
            onLoadingChange={handleLoadingChange}
          />
        ),
        overlay: true,
      },
    ],
    [
      user.id,
      user.avatarUrl,
      defaultCurrencyPromise,
      defaultCountryCodePromise,
      handleTeamCreated,
      handleNameSet,
      handleLoadingChange,
    ],
  );

  const currentStep = steps[step - 1];

  useEffect(() => {
    if (currentStep?.key === "create-team") {
      router.prefetch("/");
    }
  }, [currentStep?.key, router]);

  if (!currentStep) return null;

  return (
    <div className="h-screen overflow-hidden flex relative">
      <nav className="fixed top-0 left-0 right-0 z-50 w-full pointer-events-none">
        <div className="relative py-3 xl:py-4 px-4 sm:px-4 md:px-4 lg:px-4 xl:px-6 2xl:px-8 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-6 h-6">
              <Icons.LogoSmall className="w-full h-full text-foreground" />
            </div>
            {hasOtherTeams && (
              <Link
                href="/teams"
                className="pointer-events-auto text-xs text-muted-foreground hover:text-foreground transition-colors"
              >
                Select team
              </Link>
            )}
          </div>
          <div className="pointer-events-auto">
            <OnboardingUserMenu />
          </div>
        </div>
      </nav>

      {/* Left Side - Illustration */}
      <div className="hidden lg:flex lg:w-1/2 relative overflow-hidden bg-[#f7f7f7] dark:bg-[#080808] items-center justify-center p-8 m-2">
        <AnimatePresence mode="wait">
          <motion.div
            key={currentStep.key}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.35 }}
            className="w-full h-full max-w-[560px] max-h-[700px] flex items-center justify-center"
          >
            {currentStep.animation}
          </motion.div>
        </AnimatePresence>

        {currentStep.overlay && <GradientOverlay />}
      </div>

      {/* Right Side - Onboarding content */}
      <div className="w-full lg:w-1/2 flex flex-col items-center p-8 lg:p-12 pt-10 dark:bg-[#0c0c0c] text-foreground">
        <div className="w-full max-w-md flex flex-col h-full relative">
          <div className="relative h-6 mb-2">
            <div className="absolute inset-0 flex items-center justify-center">
              <ProgressBar currentStep={step} totalSteps={totalSteps} />
            </div>
          </div>

          <div className="flex-1 flex flex-col justify-center pt-20 min-h-0 overflow-y-auto scrollbar-hide">
            <motion.div
              layout
              transition={{ layout: { duration: 0.3, ease: "easeInOut" } }}
            >
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={stepKey}
                  layout
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{
                    opacity: { duration: 0.2 },
                    layout: { duration: 0.3, ease: "easeInOut" },
                  }}
                >
                  {currentStep.content}
                </motion.div>
              </AnimatePresence>
            </motion.div>
          </div>

          <div className="mt-auto pt-8">
            <div className="flex justify-end">
              <SubmitButton
                type="submit"
                form={`${currentStep.key}-form`}
                isSubmitting={isSubmitting}
                className="px-4 py-2 bg-primary text-primary-foreground font-medium text-sm hover:bg-primary/90 transition-colors"
              >
                {currentStep.key === "create-team" ? "Finish" : "Continue"}
              </SubmitButton>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
