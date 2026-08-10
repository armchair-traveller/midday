import { SettingsNavigation } from "@/components/settings-navigation";

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <div className="max-w-[800px]">
      <SettingsNavigation />

      <main className="mt-8">{children}</main>
    </div>
  );
}
