"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { cn } from "@midday/ui/cn";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormMessage,
} from "@midday/ui/form";
import { Input } from "@midday/ui/input";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@midday/ui/input-otp";
import { Spinner } from "@midday/ui/spinner";
import { SubmitButton } from "@midday/ui/submit-button";
import { useSearchParams } from "next/navigation";
import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod/v3";
import { requestOtpAction } from "@/actions/request-otp-action";
import { verifyOtpAction } from "@/actions/verify-otp-action";

const formSchema = z.object({
  email: z.string().email(),
});

type Props = {
  className?: string;
};

export function OTPSignIn({ className }: Props) {
  const [isSent, setSent] = useState(false);
  const [email, setEmail] = useState<string>();
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const searchParams = useSearchParams();

  const requestOtp = useAction(requestOtpAction, {
    onSuccess: ({ data }) => {
      if (data?.ok) {
        setEmail(data.email);
        setErrorMessage(null);
        setSent(true);
      } else {
        setErrorMessage(
          data?.error ??
            "Access denied. This workspace is restricted to the configured owner.",
        );
      }
    },
    onError: () => {
      setErrorMessage("Unable to send verification code. Please try again.");
    },
  });

  const verifyOtp = useAction(verifyOtpAction, {
    onError: ({ error }) => {
      setErrorMessage(
        error.serverError ?? "Invalid or expired verification code.",
      );
    },
  });

  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      email: "",
    },
  });

  function onSubmit({ email: submittedEmail }: z.infer<typeof formSchema>) {
    setErrorMessage(null);
    requestOtp.execute({ email: submittedEmail });
  }

  function onComplete(token: string) {
    if (!email) return;

    setErrorMessage(null);
    const returnTo = searchParams.get("return_to");

    verifyOtp.execute({
      token,
      email,
      redirectTo: returnTo ? `/${returnTo.replace(/^\/+/, "")}` : "/",
    });
  }

  if (isSent) {
    return (
      <div className={cn("flex flex-col space-y-4 items-center", className)}>
        <div className="h-[62px] w-full flex items-center justify-center">
          {verifyOtp.isExecuting ? (
            <div className="flex items-center justify-center h-full bg-background/95 border border-input w-full">
              <div className="flex items-center space-x-2 bg-background px-4 py-2 rounded-md shadow-sm">
                <Spinner size={16} className="text-primary" />
                <span className="text-sm text-foreground font-medium">
                  Verifying...
                </span>
              </div>
            </div>
          ) : (
            <InputOTP
              maxLength={6}
              autoFocus
              onComplete={onComplete}
              disabled={verifyOtp.isExecuting}
              render={({ slots }) => (
                <InputOTPGroup>
                  {slots.map((slot, index) => (
                    <InputOTPSlot
                      key={index.toString()}
                      {...slot}
                      className="w-[62px] h-[62px]"
                    />
                  ))}
                </InputOTPGroup>
              )}
            />
          )}
        </div>

        {errorMessage && (
          <p className="text-xs text-destructive text-center">{errorMessage}</p>
        )}

        <div className="flex space-x-2">
          <span className="text-sm text-[#878787]">
            Didn&apos;t receive the email?
          </span>
          <button
            onClick={() => {
              setErrorMessage(null);
              setSent(false);
            }}
            type="button"
            className="text-sm text-primary underline font-medium"
            disabled={verifyOtp.isExecuting}
          >
            Resend code
          </button>
        </div>
      </div>
    );
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="w-full">
        <div className={cn("flex flex-col space-y-4", className)}>
          <FormField
            control={form.control}
            name="email"
            render={({ field }) => (
              <FormItem>
                <FormControl>
                  <Input
                    placeholder="Enter email address"
                    {...field}
                    autoCapitalize="false"
                    autoCorrect="false"
                    spellCheck="false"
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          {errorMessage && (
            <p className="text-xs text-destructive">{errorMessage}</p>
          )}

          <SubmitButton
            type="submit"
            className="bg-primary px-6 py-4 text-secondary font-medium flex space-x-2 h-[40px] w-full"
            isSubmitting={requestOtp.isExecuting}
          >
            Continue
          </SubmitButton>
        </div>
      </form>
    </Form>
  );
}
