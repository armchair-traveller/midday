"use client";

import type { RouterOutputs } from "@api/trpc/routers/_app";
import { useEffect } from "react";
import { FormProvider } from "react-hook-form";
import { useZodForm } from "@/hooks/use-zod-form";
import { useInvoiceEditorStore } from "@/store/invoice-editor";
import {
  type InvoiceFormValues,
  invoiceFormSchema,
  invoiceTemplateSchema,
  lineItemSchema,
  recurringConfigSchema,
} from "./schema";

export {
  type InvoiceFormValues,
  invoiceFormSchema,
  invoiceTemplateSchema,
  lineItemSchema,
  recurringConfigSchema,
};

type FormContextProps = {
  children: React.ReactNode;
  data?: RouterOutputs["invoice"]["getById"];
  defaultSettings?: RouterOutputs["invoice"]["defaultSettings"];
};

export function FormContext({
  children,
  data,
  defaultSettings,
}: FormContextProps) {
  const form = useZodForm(invoiceFormSchema, {
    // @ts-expect-error
    defaultValues: defaultSettings,
    mode: "onChange",
  });

  useEffect(() => {
    form.reset({
      ...(defaultSettings ?? {}),
      ...(data ?? {}),
      // @ts-expect-error
      template: {
        ...(defaultSettings?.template ?? {}),
        ...(data?.template ?? {}),
      },
      customerId: data?.customerId ?? defaultSettings?.customerId ?? undefined,
    });

    // Signal that a reset happened. The auto-save effect will capture the
    // baseline snapshot on the first debounce tick — after all child effects
    // (Summary, etc.) have finished normalizing values.
    useInvoiceEditorStore.getState().markReset();
  }, [data, defaultSettings]);

  return <FormProvider {...form}>{children}</FormProvider>;
}
