"use client";

import { uniqueCurrencies } from "@midday/location/currencies";
import { Button } from "@midday/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@midday/ui/dialog";
import { Input } from "@midday/ui/input";
import { Label } from "@midday/ui/label";
import { SubmitButton } from "@midday/ui/submit-button";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { SelectCurrency } from "@/components/select-currency";
import { useTeamQuery } from "@/hooks/use-team";
import { useTRPC } from "@/trpc/client";

export function AddAccountButton({ onClick }: { onClick?: () => void }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const { data: team } = useTeamQuery();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [currency, setCurrency] = useState<string>(team?.baseCurrency ?? "USD");

  const createAccountMutation = useMutation(
    trpc.bankAccounts.create.mutationOptions({
      onSuccess: () => {
        queryClient.invalidateQueries({
          queryKey: trpc.bankAccounts.get.queryKey(),
        });
        queryClient.invalidateQueries({
          queryKey: trpc.overview.summary.queryKey(),
        });
        setName("");
        setOpen(false);
      },
    }),
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    createAccountMutation.mutate({
      name: trimmed,
      currency,
      manual: true,
    });
  };

  return (
    <>
      <Button
        onClick={() => {
          setCurrency(team?.baseCurrency ?? "USD");
          setOpen(true);
          onClick?.();
        }}
      >
        Add account
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-[420px]">
          <form onSubmit={handleSubmit} className="p-4 space-y-4">
            <DialogHeader>
              <DialogTitle>Add manual account</DialogTitle>
              <DialogDescription>
                Create an account to organize your manually entered and
                CSV-imported transactions.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-2">
              <Label htmlFor="manual-account-name">Account name</Label>
              <Input
                id="manual-account-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Checking account"
                autoFocus
                required
              />
            </div>

            <div className="space-y-2">
              <Label>Currency</Label>
              <SelectCurrency
                currencies={uniqueCurrencies}
                value={currency}
                onChange={(value) => setCurrency(value)}
              />
            </div>

            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setOpen(false)}
              >
                Cancel
              </Button>
              <SubmitButton
                type="submit"
                isSubmitting={createAccountMutation.isPending}
                disabled={!name.trim()}
              >
                Create account
              </SubmitButton>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
