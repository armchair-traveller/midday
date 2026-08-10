type SignInUser = {
  fullName?: string | null;
  teamId?: string | null;
  createdAt?: Date | string | null;
};

export function getPostSignInDestination(
  user: SignInUser | null | undefined,
): "dashboard" | "onboarding" {
  return !user?.fullName || !user.teamId ? "onboarding" : "dashboard";
}
