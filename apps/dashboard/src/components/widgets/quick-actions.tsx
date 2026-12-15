"use client";

import { Icons } from "@midday/ui/icons";
import { formatISO } from "date-fns";
import { useCustomerParams } from "@/hooks/use-customer-params";
import { useInboxUpload } from "@/hooks/use-inbox-upload";
import { useInvoiceParams } from "@/hooks/use-invoice-params";
import { useTrackerParams } from "@/hooks/use-tracker-params";
import { useTransactionParams } from "@/hooks/use-transaction-params";

const buttonClassName =
  "flex items-center gap-1.5 border border-border bg-white hover:bg-[#f7f7f7] hover:border-input dark:bg-[#0c0c0c] dark:hover:bg-[#0f0f0f] dark:hover:border-input px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground transition-all duration-300 cursor-pointer group";

const iconClassName =
  "text-muted-foreground group-hover:text-foreground transition-colors duration-300";

export function QuickActions() {
  const { setParams: setInvoiceParams } = useInvoiceParams();
  const { setParams: setTransactionParams } = useTransactionParams();
  const { setParams: setCustomerParams } = useCustomerParams();
  const { setParams: setTrackerParams } = useTrackerParams();
  const { openFilePicker } = useInboxUpload();

  const actions = [
    {
      label: "Create Invoice",
      icon: Icons.Invoice,
      onClick: () => setInvoiceParams({ invoiceType: "create" }),
    },
    {
      label: "Add Transaction",
      icon: Icons.CreateTransaction,
      onClick: () => setTransactionParams({ createTransaction: true }),
    },
    {
      label: "Add Customer",
      icon: Icons.Customers,
      onClick: () => setCustomerParams({ createCustomer: true }),
    },
    {
      label: "Track Time",
      icon: Icons.Tracker,
      onClick: () =>
        setTrackerParams({
          selectedDate: formatISO(new Date(), { representation: "date" }),
        }),
    },
  ] as const;

  return (
    <div className="flex items-center justify-center gap-3 pt-2 pb-12 w-full flex-wrap">
      {actions.map(({ label, icon: Icon, onClick }) => (
        <button
          key={label}
          type="button"
          data-track="Assistant Quick Action"
          data-action={label}
          className={buttonClassName}
          onClick={onClick}
        >
          <Icon size={13} className={iconClassName} />
          <span>{label}</span>
        </button>
      ))}

      <button
        type="button"
        data-track="Assistant Quick Action"
        data-action="Upload Receipt"
        className={buttonClassName}
        onClick={openFilePicker}
      >
        <Icons.Inbox2 size={13} className={iconClassName} />
        <span>Upload Receipt</span>
      </button>
    </div>
  );
}
