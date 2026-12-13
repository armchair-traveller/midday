import { createClient } from "@midday/supabase/server";
import { isAllowedOwnerEmail } from "@midday/utils/owner-auth";
import { redirect } from "next/navigation";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const supabase = await createClient();
  const {
    data: { user: authUser },
    error,
  } = await supabase.auth.getUser();

  if (error || !authUser) {
    redirect("/login");
  }

  if (!isAllowedOwnerEmail(authUser.email)) {
    redirect("/login?error=unauthorized");
  }

  return children;
}
