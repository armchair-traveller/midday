import { Card } from "@midday/ui/card";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Billing | Midday",
};

export default function Billing() {
  return (
    <div>
      <h2 className="text-lg font-medium leading-none tracking-tight mb-4">
        Billing
      </h2>

      <Card className="flex flex-col gap-2 p-4">
        <p className="text-sm font-medium">Billing is disabled</p>
        <p className="text-xs text-muted-foreground leading-relaxed">
          This self-hosted edition does not connect to a subscription provider.
          Checkout, plan changes, and recurring charges are unavailable.
        </p>
      </Card>
    </div>
  );
}
